-- Speaker and window templates ([TPL:n]) belong to a language set, not to the string catalog: each set owns its full
-- list, edited as a whole, and its published bundle rewrites the game's list (templates.patch.asm). A set without a
-- list of its own uses the original North American list, held by the game's first base language.
alter table public.languages add column templates jsonb
  check (templates is null or (jsonb_typeof(templates) = 'array' and jsonb_array_length(templates) between 1 and 128));

-- The list a set publishes and previews with: its own, otherwise the first base language's (the original ROM's).
create function public.language_templates(p_language uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(l.templates, (
    select b.templates from public.languages b
    where b.game_id = l.game_id and b.base and b.templates is not null
    order by b.sort_order limit 1
  ), '[]'::jsonb)
  from public.languages l where l.id = p_language;
$$;

-- Replaces a set's whole template list (null: back to the original list). Maintainers and owners; never base sets.
create function public.update_language_templates(p_language uuid, p_templates jsonb, p_version integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_lang public.languages;
  v_item jsonb;
begin
  select * into v_lang from public.languages where id = p_language for update;
  if not found or not public.can_view_language(p_language) then
    raise exception 'not_found';
  end if;
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_version is not null and p_version <> v_lang.version then
    raise exception 'version_conflict' using errcode = '40001';
  end if;
  if p_templates is not null and jsonb_typeof(p_templates) = 'null' then
    p_templates := null;
  end if;
  if p_templates is not null then
    if jsonb_typeof(p_templates) <> 'array' or jsonb_array_length(p_templates) not between 1 and 128 then
      raise exception 'invalid_templates';
    end if;
    for v_item in select value from jsonb_array_elements(p_templates) loop
      if jsonb_typeof(v_item) <> 'string' or char_length(v_item #>> '{}') > 200 or (v_item #>> '{}') ~ '[`\r\n]' then
        raise exception 'invalid_templates';
      end if;
    end loop;
  end if;
  update public.languages set templates = p_templates, version = version + 1, updated_at = now()
  where id = p_language returning * into v_lang;
  perform public.log_activity(p_language, 'templates_updated',
    jsonb_build_object('count', case when p_templates is null then null else jsonb_array_length(p_templates) end));
  return to_jsonb(v_lang) || jsonb_build_object('templates_effective', public.language_templates(p_language));
end;
$$;

create or replace function public.language_by_code(p_game text, p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(l) || jsonb_build_object('my_role', public.member_role(l.id), 'game_slug', g.slug,
    'templates_effective', public.language_templates(l.id))
  from public.languages l join public.games g on g.id = l.game_id
  where g.slug = p_game and l.code = lower(p_code) and public.can_view_language(l.id);
$$;

create or replace function public.request_publish(p_language uuid, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_lang public.languages;
  v_game public.games;
  v_winners jsonb;
  v_n integer;
  v_status text;
  v_id uuid;
begin
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_lang from public.languages where id = p_language;
  select * into v_game from public.games where id = v_lang.game_id;
  if v_lang.publish_target is null then
    raise exception 'publish_disabled';
  end if;
  if v_lang.status = 'archived' then
    raise exception 'language_archived' using errcode = '42501';
  end if;
  if exists (select 1 from public.publish_jobs where language_id = p_language and status in ('awaiting_approval', 'queued', 'running')) then
    raise exception 'publish_in_progress';
  end if;
  perform public.check_rate_limit('publish', 10, interval '1 day');
  v_winners := public.language_winners(p_language);
  v_n := jsonb_array_length(v_winners);
  if v_n = 0 then
    raise exception 'nothing_to_publish';
  end if;
  v_status := case when coalesce(v_game.settings ->> 'publishPolicy', 'maintainer') = 'admin' and not public.is_admin()
                   then 'awaiting_approval' else 'queued' end;
  insert into public.publish_jobs (language_id, requested_by, approved_by, status, stats, snapshot)
  values (p_language, auth.uid(), case when v_status = 'queued' then auth.uid() end, v_status,
    jsonb_build_object('count', v_n, 'total', (select count(*) from public.catalog_strings where game_id = v_lang.game_id), 'note', nullif(btrim(coalesce(p_note, '')), '')),
    jsonb_build_object('code', v_lang.code, 'name', v_lang.name, 'native_name', v_lang.native_name, 'target', v_lang.publish_target,
                       'language_version', v_lang.version, 'winners', v_winners, 'templates', public.language_templates(p_language)))
  returning id into v_id;
  perform public.log_activity(p_language, 'publish_requested', jsonb_build_object('job_id', v_id, 'count', v_n, 'status', v_status));
  return v_id;
end;
$$;

create or replace function public.publish_claim(p_job uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j public.publish_jobs;
  g public.games;
  l public.languages;
begin
  update public.publish_jobs set status = 'running', updated_at = now()
   where id = p_job and (status = 'queued' or (status = 'running' and updated_at < now() - interval '10 minutes'))
  returning * into j;
  if not found then
    return null;
  end if;
  select * into l from public.languages where id = j.language_id;
  select * into g from public.games where id = l.game_id;
  return jsonb_build_object('job', to_jsonb(j) - 'snapshot', 'snapshot', j.snapshot,
    'game', jsonb_build_object('slug', g.slug, 'repo', g.repo, 'modules_path', g.modules_path, 'templates', g.settings -> 'templates'),
    'language', jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'publish_target', l.publish_target));
end;
$$;

revoke all on function public.language_templates(uuid), public.update_language_templates(uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.language_templates(uuid) to service_role;
grant execute on function public.update_language_templates(uuid, jsonb, integer) to authenticated;
