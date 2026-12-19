-- Client RPCs, part 3: notifications, profiles, translation memory, import/export, publishing,
-- Discord integrations, administration, account deletion.

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create function public.mark_notifications_read(p_ids bigint[] default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end;
$$;

create function public.list_notifications(p_limit integer default 50, p_before bigint default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id, 'type', q.type, 'payload', q.payload, 'read', q.read_at is not null, 'created_at', q.created_at,
    'language', (select jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'game', g.slug)
                 from public.languages l join public.games g on g.id = l.game_id where l.id = nullif(q.payload ->> 'language_id', '')::uuid)
  ) order by q.id desc), '[]'::jsonb)
  from (
    select * from public.notifications
    where user_id = auth.uid() and (p_before is null or id < p_before)
    order by id desc limit least(greatest(p_limit, 1), 100)
  ) q;
$$;

-- ---------------------------------------------------------------------------
-- Public profile pages
-- ---------------------------------------------------------------------------
create function public.public_profile(p_handle text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.profiles;
begin
  select * into p from public.profiles where handle = lower(p_handle);
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'bio', p.bio,
    'xp', p.xp, 'level', p.xp / 100, 'created_at', p.created_at, 'deleted', p.deleted_at is not null,
    'role', p.role,
    'variants', (select count(*) from public.variants v where v.author_id = p.id and v.status = 'active' and public.can_view_language(v.language_id)),
    'wins', (select count(*) from public.string_state s join public.variants v on v.id = s.selected_variant_id
             where v.author_id = p.id and public.can_view_language(s.language_id)),
    'votes', (select count(*) from public.xp_events x where x.user_id = p.id and x.kind = 'vote'),
    'languages', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'game', g.slug, 'role', m.role,
        'variants', (select count(*) from public.variants v where v.language_id = l.id and v.author_id = p.id and v.status = 'active'))
        order by l.name)
      from public.language_members m
      join public.languages l on l.id = m.language_id and l.visibility = 'public' and l.status <> 'archived'
      join public.games g on g.id = l.game_id
      where m.user_id = p.id and m.state = 'active'), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('language_id', q.language_id, 'language', q.name, 'code', q.code, 'game', q.slug, 'key', q.string_key,
        'text', q.text, 'created_at', q.created_at, 'selected', q.selected) order by q.created_at desc)
      from (
        select v.language_id, l.name, l.code, g.slug, v.string_key, v.text, v.created_at, (s.selected_variant_id = v.id) as selected
        from public.variants v
        join public.languages l on l.id = v.language_id and l.visibility = 'public' and l.status <> 'archived'
        join public.games g on g.id = l.game_id
        left join public.string_state s on s.language_id = v.language_id and s.string_key = v.string_key
        where v.author_id = p.id and v.status = 'active'
        order by v.created_at desc limit 20
      ) q), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Translation memory: winners of similar source strings in the same language
-- ---------------------------------------------------------------------------
create function public.translation_memory(p_language uuid, p_key text, p_limit integer default 5) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_game uuid;
  v_us text;
begin
  if not public.can_view_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select l.game_id into v_game from public.languages l where l.id = p_language;
  select regexp_replace(c.us, '\[[^\]]*\]', ' ', 'g') into v_us from public.catalog_strings c where c.game_id = v_game and c.key = p_key;
  if v_us is null or char_length(btrim(v_us)) < 6 then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('key', q.key, 'score', round(q.score::numeric, 2), 'source', q.src, 'text', q.text) order by q.score desc)
    from (
      select c.key, extensions.similarity(regexp_replace(c.us, '\[[^\]]*\]', ' ', 'g'), v_us) as score,
             left(regexp_replace(c.us, '\[[^\]]*\]', ' ', 'g'), 200) as src, v.text
      from public.catalog_strings c
      join public.string_state s on s.language_id = p_language and s.string_key = c.key and s.selected_variant_id is not null
      join public.variants v on v.id = s.selected_variant_id
      where c.game_id = v_game and c.key <> p_key
        and extensions.similarity(regexp_replace(c.us, '\[[^\]]*\]', ' ', 'g'), v_us) >= 0.45
      order by 2 desc limit least(greatest(p_limit, 1), 10)
    ) q), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Winners, export and import
-- ---------------------------------------------------------------------------
-- Winning text per string, with author credit (opt-in only). Internal; also used for publish snapshots.
create function public.language_winners(p_language uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', s.string_key, 'text', v.text, 'variant_id', v.id,
    'credit', case when p.deleted_at is not null then null
                   when ps.credit_opt_in then coalesce(p.display_name, v.credit) else v.credit end
  ) order by s.string_key), '[]'::jsonb)
  from public.string_state s
  join public.variants v on v.id = s.selected_variant_id and v.status = 'active'
  left join public.profiles p on p.id = v.author_id
  left join public.profile_settings ps on ps.user_id = v.author_id
  where s.language_id = p_language;
$$;

create function public.export_language(p_language uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  l public.languages;
begin
  select * into l from public.languages where id = p_language;
  if not found or not public.can_view_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object('code', l.code, 'name', l.name, 'native_name', l.native_name, 'exported_at', now(),
    'strings', public.language_winners(p_language));
end;
$$;

-- Bulk import (maintainers): items = [{ "key": "...", "text": "..." }]. Imported variants have no author slot.
create function public.import_variants(p_language uuid, p_items jsonb, p_credit text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_lang public.languages;
  v_item jsonb;
  v_ok integer := 0;
  v_errors jsonb := '[]'::jsonb;
  v_err text;
  v_text text;
  v_key text;
begin
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_lang from public.languages where id = p_language;
  if v_lang.status in ('frozen', 'archived') then
    raise exception 'language_frozen' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 3000 then
    raise exception 'invalid_import';
  end if;
  perform public.check_rate_limit('import', 10, interval '1 day');
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_key := v_item ->> 'key';
    v_text := btrim(coalesce(v_item ->> 'text', ''));
    v_err := public.validate_variant_text(v_lang.game_id, v_key, v_text);
    if v_err is not null then
      v_errors := v_errors || jsonb_build_object('key', v_key, 'rule', v_err);
      continue;
    end if;
    if exists (select 1 from public.variants where language_id = p_language and string_key = v_key and status = 'active' and text = v_text) then
      continue;
    end if;
    insert into public.variants (language_id, string_key, author_id, text, origin, credit)
    values (p_language, v_key, null, v_text, 'imported', nullif(btrim(coalesce(p_credit, '')), ''));
    v_ok := v_ok + 1;
  end loop;
  perform public.log_activity(p_language, 'variants_imported', jsonb_build_object('count', v_ok));
  return jsonb_build_object('imported', v_ok, 'errors', v_errors);
end;
$$;

-- ---------------------------------------------------------------------------
-- Publishing
-- ---------------------------------------------------------------------------
create function public.request_publish(p_language uuid, p_note text default null) returns uuid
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
                       'language_version', v_lang.version, 'winners', v_winners))
  returning id into v_id;
  perform public.log_activity(p_language, 'publish_requested', jsonb_build_object('job_id', v_id, 'count', v_n, 'status', v_status));
  return v_id;
end;
$$;

create function public.approve_publish(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.publish_jobs set status = 'queued', approved_by = auth.uid(), updated_at = now()
   where id = p_job and status = 'awaiting_approval';
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

create function public.cancel_publish(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  j public.publish_jobs;
begin
  select * into j from public.publish_jobs where id = p_job;
  if not found or not public.can_manage_language(j.language_id) then
    raise exception 'not_found';
  end if;
  if j.status not in ('awaiting_approval', 'queued') then
    raise exception 'cannot_cancel';
  end if;
  update public.publish_jobs set status = 'closed', error = 'cancelled', updated_at = now() where id = p_job;
end;
$$;

-- service_role only: the publish-language Edge Function claims a queued job (or one it already owns on retry).
create function public.publish_claim(p_job uuid) returns jsonb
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
    'game', jsonb_build_object('slug', g.slug, 'repo', g.repo, 'modules_path', g.modules_path),
    'language', jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'publish_target', l.publish_target));
end;
$$;

-- service_role only: progress reports from the Edge Function and the GitHub webhook.
create function public.publish_update(p_job uuid, p_patch jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  j public.publish_jobs;
  v_status text;
begin
  select * into j from public.publish_jobs where id = p_job for update;
  if not found then
    raise exception 'not_found';
  end if;
  v_status := coalesce(p_patch ->> 'status', j.status);
  update public.publish_jobs set
    status = v_status,
    bundle_hash = coalesce(p_patch ->> 'bundle_hash', bundle_hash),
    branch = coalesce(p_patch ->> 'branch', branch),
    pr_number = coalesce((p_patch ->> 'pr_number')::integer, pr_number),
    pr_url = coalesce(p_patch ->> 'pr_url', pr_url),
    commit_sha = coalesce(p_patch ->> 'commit_sha', commit_sha),
    error = case when p_patch ? 'error' then p_patch ->> 'error' else error end,
    stats = stats || coalesce(p_patch -> 'stats', '{}'::jsonb),
    snapshot = case when v_status in ('merged', 'closed', 'failed') then null else snapshot end,
    updated_at = now()
  where id = p_job;
  if v_status is distinct from j.status then
    if v_status = 'pr_open' then
      update public.languages set last_published_at = now() where id = j.language_id;
      insert into public.activity_events (game_id, language_id, actor_id, type, payload)
      select l.game_id, l.id, j.requested_by, 'publish_pr_opened',
             jsonb_build_object('job_id', j.id, 'pr_url', p_patch ->> 'pr_url', 'pr_number', (p_patch ->> 'pr_number')::integer, 'count', j.stats -> 'count')
      from public.languages l where l.id = j.language_id;
    elsif v_status = 'merged' then
      insert into public.activity_events (game_id, language_id, actor_id, type, payload)
      select l.game_id, l.id, j.requested_by, 'publish_merged',
             jsonb_build_object('job_id', j.id, 'pr_url', coalesce(p_patch ->> 'pr_url', j.pr_url), 'count', j.stats -> 'count')
      from public.languages l where l.id = j.language_id;
    elsif v_status = 'failed' then
      perform public.notify_user(j.requested_by, 'publish_failed', jsonb_build_object('language_id', j.language_id, 'job_id', j.id, 'error', p_patch ->> 'error'));
    end if;
    if v_status in ('pr_open', 'merged') then
      perform public.notify_user(j.requested_by, 'publish_' || v_status, jsonb_build_object('language_id', j.language_id, 'job_id', j.id, 'pr_url', coalesce(p_patch ->> 'pr_url', j.pr_url)));
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Discord integrations (webhook URL lives in Vault; clients never read it back)
-- ---------------------------------------------------------------------------
create function public.set_discord_integration(
  p_scope text, p_language uuid, p_game text, p_webhook text, p_label text, p_events text[], p_enabled boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_game uuid;
  v_existing public.discord_integrations;
  v_secret uuid;
  v_id uuid;
  v_events text[];
begin
  if p_scope not in ('global', 'game', 'language', 'moderation') then
    raise exception 'invalid_scope';
  end if;
  if p_scope = 'language' then
    if p_language is null or not public.can_manage_language(p_language) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    select game_id into v_game from public.languages where id = p_language;
  else
    if not public.is_admin() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    p_language := null;
    if p_scope = 'game' then
      select id into v_game from public.games where slug = p_game;
      if v_game is null then
        raise exception 'unknown_game';
      end if;
    end if;
  end if;
  v_events := coalesce(p_events, '{}');
  if exists (select 1 from unnest(v_events) e where e not in (
    'variant_created', 'variant_selected', 'milestone', 'contributor_joined', 'language_public', 'language_frozen',
    'publish_pr_opened', 'publish_merged', 'report_created', 'digest')) then
    raise exception 'invalid_events';
  end if;
  if p_webhook is not null and p_webhook !~ '^https://(discord|discordapp)\.com/api/webhooks/[0-9]+/[A-Za-z0-9_-]+$' then
    raise exception 'invalid_webhook';
  end if;

  if p_scope = 'language' then
    select * into v_existing from public.discord_integrations where language_id = p_language;
  else
    select * into v_existing from public.discord_integrations
     where scope = p_scope and language_id is null and game_id is not distinct from v_game limit 1;
  end if;

  if found then
    v_secret := v_existing.webhook_secret_id;
    if p_webhook is not null then
      if v_secret is null then
        v_secret := vault.create_secret(p_webhook, 'discord_' || v_existing.id::text);
      else
        perform vault.update_secret(v_secret, p_webhook);
      end if;
    end if;
    update public.discord_integrations
       set webhook_secret_id = v_secret, label = coalesce(p_label, label), events = v_events, enabled = coalesce(p_enabled, true), last_error = null
     where id = v_existing.id returning id into v_id;
  else
    if p_webhook is null then
      raise exception 'webhook_required';
    end if;
    insert into public.discord_integrations (scope, game_id, language_id, label, events, enabled, created_by)
    values (p_scope, v_game, p_language, p_label, v_events, coalesce(p_enabled, true), auth.uid())
    returning id into v_id;
    v_secret := vault.create_secret(p_webhook, 'discord_' || v_id::text);
    update public.discord_integrations set webhook_secret_id = v_secret where id = v_id;
  end if;
  return v_id;
end;
$$;

create function public.delete_discord_integration(p_integration uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.discord_integrations;
begin
  select * into d from public.discord_integrations where id = p_integration;
  if not found then
    raise exception 'not_found';
  end if;
  if d.scope = 'language' and not public.can_manage_language(d.language_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if d.scope <> 'language' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.discord_integrations where id = p_integration;
  if d.webhook_secret_id is not null then
    delete from vault.secrets where id = d.webhook_secret_id;
  end if;
end;
$$;

create function public.test_discord_integration(p_integration uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.discord_integrations;
begin
  select * into d from public.discord_integrations where id = p_integration;
  if not found or (d.scope = 'language' and not public.can_manage_language(d.language_id)) or (d.scope <> 'language' and not public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.check_rate_limit('discord_test', 10, interval '1 hour');
  insert into public.discord_outbox (integration_id, language_id, event_type, payload)
  values (d.id, d.language_id, 'test', jsonb_build_object('by', auth.uid()));
end;
$$;

-- ---------------------------------------------------------------------------
-- Administration
-- ---------------------------------------------------------------------------
create function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles where deleted_at is null),
    'banned', (select count(*) from public.profiles where banned_at is not null),
    'languages', (select count(*) from public.languages where status <> 'archived'),
    'variants', (select count(*) from public.variants where status = 'active'),
    'open_reports', (select count(*) from public.reports where status = 'open'),
    'pending_publish', (select count(*) from public.publish_jobs where status = 'awaiting_approval'),
    'failed_publish', (select count(*) from public.publish_jobs where status = 'failed' and created_at > now() - interval '7 days'),
    'outbox_pending', (select count(*) from public.discord_outbox where status in ('pending', 'failed')),
    'outbox_dead', (select count(*) from public.discord_outbox where status = 'dead'));
end;
$$;

create function public.admin_list_users(p_search text default '', p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'handle', p.handle, 'display_name', p.display_name, 'role', p.role, 'xp', p.xp,
      'banned', p.banned_at is not null, 'created_at', p.created_at) order by p.created_at desc)
    from (select * from public.profiles
          where deleted_at is null and (p_search = '' or handle ilike '%' || p_search || '%' or display_name ilike '%' || p_search || '%')
          order by created_at desc limit least(greatest(p_limit, 1), 200)) p), '[]'::jsonb);
end;
$$;

create function public.admin_ban_user(p_user uuid, p_banned boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user = auth.uid() then
    raise exception 'cannot_ban_self';
  end if;
  update public.profiles set banned_at = case when p_banned then now() else null end where id = p_user and role <> 'admin';
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

create function public.admin_set_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_role not in ('user', 'admin') then
    raise exception 'invalid_role';
  end if;
  if p_user = auth.uid() then
    raise exception 'cannot_change_self';
  end if;
  update public.profiles set role = p_role where id = p_user and deleted_at is null;
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Account deletion (service_role; called by the delete-account Edge Function before it removes the auth user)
-- ---------------------------------------------------------------------------
create function public.anonymize_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l record;
  v_heir uuid;
begin
  for l in select id from public.languages where owner_id = p_user loop
    select m.user_id into v_heir from public.language_members m
     where m.language_id = l.id and m.user_id <> p_user and m.state = 'active' and m.role in ('maintainer', 'contributor')
     order by (m.role = 'maintainer') desc, m.created_at limit 1;
    if v_heir is null then
      update public.languages set status = 'archived', visibility = 'private', updated_at = now(), version = version + 1 where id = l.id;
    else
      update public.languages set owner_id = v_heir, updated_at = now(), version = version + 1 where id = l.id;
      update public.language_members set role = 'owner' where language_id = l.id and user_id = v_heir;
    end if;
  end loop;
  delete from public.language_members where user_id = p_user;
  delete from public.notifications where user_id = p_user;
  delete from public.xp_events where user_id = p_user;
  delete from public.rate_limit_hits where user_id = p_user;
  delete from public.profile_settings where user_id = p_user;
  update public.comments set body = '[deleted]', status = 'deleted' where author_id = p_user;
  update public.profiles set
    handle = 'former_' || substr(replace(p_user::text, '-', ''), 1, 12),
    display_name = 'Former contributor', avatar_url = null, bio = '', xp = 0, role = 'user', deleted_at = now()
  where id = p_user;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function
  public.mark_notifications_read(bigint[]), public.list_notifications(integer, bigint), public.public_profile(text),
  public.translation_memory(uuid, text, integer), public.language_winners(uuid), public.export_language(uuid),
  public.import_variants(uuid, jsonb, text), public.request_publish(uuid, text), public.approve_publish(uuid),
  public.cancel_publish(uuid), public.publish_claim(uuid), public.publish_update(uuid, jsonb),
  public.set_discord_integration(text, uuid, text, text, text, text[], boolean), public.delete_discord_integration(uuid),
  public.test_discord_integration(uuid), public.admin_overview(), public.admin_list_users(text, integer),
  public.admin_ban_user(uuid, boolean), public.admin_set_role(uuid, text), public.anonymize_user(uuid)
from public, anon, authenticated;

grant execute on function public.public_profile(text), public.translation_memory(uuid, text, integer), public.export_language(uuid)
to anon, authenticated;
grant execute on function
  public.mark_notifications_read(bigint[]), public.list_notifications(integer, bigint), public.import_variants(uuid, jsonb, text),
  public.request_publish(uuid, text), public.approve_publish(uuid), public.cancel_publish(uuid),
  public.set_discord_integration(text, uuid, text, text, text, text[], boolean), public.delete_discord_integration(uuid),
  public.test_discord_integration(uuid), public.admin_overview(), public.admin_list_users(text, integer),
  public.admin_ban_user(uuid, boolean), public.admin_set_role(uuid, text)
to authenticated;
grant execute on function public.publish_claim(uuid), public.publish_update(uuid, jsonb), public.anonymize_user(uuid), public.language_winners(uuid)
to service_role;
