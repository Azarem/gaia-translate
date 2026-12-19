-- Client RPCs, part 2: browsing, variants, votes, selection, comments, glossary, reports, stats.

-- ---------------------------------------------------------------------------
-- Browsing
-- ---------------------------------------------------------------------------
-- Compact per-string state for the list view. Only strings that have variants appear; everything else is
-- "untranslated" by absence, which keeps the payload tiny.
create function public.language_overview(p_language uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_view_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'k', s.string_key,
      'n', s.variant_count,
      't', round(s.top_wilson::numeric, 3),
      's', s.selected_variant_id,
      'm', s.selection_mode,
      'v', s.version,
      'mine', exists (
        select 1 from public.variants v
        where v.language_id = s.language_id and v.string_key = s.string_key and v.author_id = auth.uid() and v.status <> 'deleted'),
      'unv', auth.uid() is not null and exists (
        select 1 from public.variants v
        left join public.votes x on x.variant_id = v.id and x.user_id = auth.uid()
        where v.language_id = s.language_id and v.string_key = s.string_key and v.status = 'active'
          and v.author_id is distinct from auth.uid() and x.user_id is null)
    ))
    from public.string_state s
    where s.language_id = p_language and (s.variant_count > 0 or s.selected_variant_id is not null)
  ), '[]'::jsonb);
end;
$$;

create function public.string_detail(p_language uuid, p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_mgr boolean;
begin
  if not public.can_view_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_mgr := public.can_manage_language(p_language);
  return jsonb_build_object(
    'key', p_key,
    'state', (
      select jsonb_build_object('selected_variant_id', s.selected_variant_id, 'mode', s.selection_mode, 'version', s.version, 'count', s.variant_count)
      from public.string_state s where s.language_id = p_language and s.string_key = p_key),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'text', v.text, 'note', v.note, 'status', v.status, 'up', v.up, 'down', v.down, 'wilson', v.wilson,
        'revision', v.revision, 'origin', v.origin, 'credit', v.credit, 'created_at', v.created_at, 'edited_at', v.edited_at,
        'author_id', v.author_id,
        'author', case when p.id is null then null else jsonb_build_object(
          'id', p.id, 'handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'xp', p.xp, 'deleted', p.deleted_at is not null) end,
        'my_vote', x.value
      ) order by v.wilson desc, v.net desc, v.created_at asc)
      from public.variants v
      left join public.profiles p on p.id = v.author_id
      left join public.votes x on x.variant_id = v.id and x.user_id = auth.uid()
      where v.language_id = p_language and v.string_key = p_key
        and (v.status = 'active' or (v.status = 'hidden' and (v.author_id = auth.uid() or v_mgr)))
    ), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'variant_id', c.variant_id, 'parent_id', c.parent_id, 'body', c.body, 'status', c.status,
        'created_at', c.created_at, 'edited_at', c.edited_at, 'author_id', c.author_id,
        'author', case when p.id is null then null else jsonb_build_object(
          'id', p.id, 'handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'xp', p.xp, 'deleted', p.deleted_at is not null) end
      ) order by c.created_at)
      from public.comments c left join public.profiles p on p.id = c.author_id
      where c.language_id = p_language and c.string_key = p_key
        and (c.status = 'active' or (c.status = 'hidden' and (c.author_id = auth.uid() or v_mgr)))
    ), '[]'::jsonb)
  );
end;
$$;

create function public.variant_history(p_variant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_var public.variants;
begin
  select * into v_var from public.variants where id = p_variant;
  if not found or not public.can_view_language(v_var.language_id) then
    raise exception 'not_found';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('revision', r.revision, 'text', r.text, 'note', r.note, 'created_at', r.created_at) order by r.revision desc)
    from public.variant_revisions r where r.variant_id = p_variant
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Variants
-- ---------------------------------------------------------------------------
-- Create or edit MY variant for a string. One per author, string and language (unique index).
-- A text change that is not similar to the old text (trigram similarity < 0.6) resets the votes so nobody
-- can swap different text under existing votes.
create function public.submit_variant(p_language uuid, p_key text, p_text text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_lang public.languages;
  v_state public.string_state;
  v_existing public.variants;
  v_text text := btrim(p_text);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_err text;
  v_id uuid;
  v_reset boolean := false;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into v_lang from public.languages where id = p_language;
  if not found or not public.can_view_language(p_language) then
    raise exception 'not_found';
  end if;
  if v_lang.status = 'frozen' then
    raise exception 'language_frozen' using errcode = '42501';
  end if;
  if not public.can_contribute(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_state from public.string_state where language_id = p_language and string_key = p_key;
  if found and v_state.selection_mode = 'locked' then
    raise exception 'string_locked' using errcode = '42501';
  end if;
  v_err := public.validate_variant_text(v_lang.game_id, p_key, v_text);
  if v_err is not null then
    raise exception 'invalid_text:%', v_err using errcode = 'P0422';
  end if;
  perform public.check_rate_limit('submit', 60, interval '1 hour');

  select * into v_existing from public.variants
   where language_id = p_language and string_key = p_key and author_id = auth.uid() and status <> 'deleted' for update;

  if found then
    if v_existing.status = 'hidden' then
      raise exception 'variant_hidden' using errcode = '42501';
    end if;
    if v_existing.text = v_text and coalesce(v_existing.note, '') = coalesce(v_note, '') then
      return jsonb_build_object('id', v_existing.id, 'created', false, 'votes_reset', false);
    end if;
    v_reset := v_existing.text <> v_text
      and (v_existing.up + v_existing.down) > 0
      and extensions.similarity(v_existing.text, v_text) < 0.6;
    if v_reset then
      delete from public.votes where variant_id = v_existing.id;
    end if;
    update public.variants
       set text = v_text, note = v_note, revision = revision + 1,
           edited_at = case when v_existing.text <> v_text then now() else edited_at end,
           updated_at = now()
     where id = v_existing.id;
    insert into public.variant_revisions (variant_id, revision, text, note, created_by)
    values (v_existing.id, v_existing.revision + 1, v_text, v_note, auth.uid());
    return jsonb_build_object('id', v_existing.id, 'created', false, 'votes_reset', v_reset);
  end if;

  insert into public.variants (language_id, string_key, author_id, text, note)
  values (p_language, p_key, auth.uid(), v_text, v_note)
  returning id into v_id;
  insert into public.variant_revisions (variant_id, revision, text, note, created_by) values (v_id, 1, v_text, v_note, auth.uid());
  perform public.award_xp(auth.uid(), p_language, 'submit', p_language::text || ':' || p_key, 25);
  perform public.log_activity(p_language, 'variant_created', jsonb_build_object('key', p_key, 'variant_id', v_id));
  if not exists (
    select 1 from public.variants where language_id = p_language and author_id = auth.uid() and id <> v_id
  ) then
    perform public.log_activity(p_language, 'contributor_joined', jsonb_build_object('user_id', auth.uid()));
  end if;
  return jsonb_build_object('id', v_id, 'created', true, 'votes_reset', false);
end;
$$;

create function public.delete_variant(p_variant uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_var public.variants;
begin
  select * into v_var from public.variants where id = p_variant and status <> 'deleted';
  if not found then
    raise exception 'not_found';
  end if;
  if v_var.author_id is distinct from auth.uid() and not public.can_manage_language(v_var.language_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_var.author_id = auth.uid() and v_var.status = 'hidden' and not public.can_manage_language(v_var.language_id) then
    -- A hidden variant keeps the slot: authors cannot delete it to resubmit.
    raise exception 'variant_hidden' using errcode = '42501';
  end if;
  update public.variants set status = 'deleted', updated_at = now() where id = p_variant;
end;
$$;

create function public.set_variant_hidden(p_variant uuid, p_hidden boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_var public.variants;
begin
  select * into v_var from public.variants where id = p_variant and status <> 'deleted';
  if not found then
    raise exception 'not_found';
  end if;
  if not public.can_manage_language(v_var.language_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.variants set status = case when p_hidden then 'hidden' else 'active' end, updated_at = now() where id = p_variant;
  perform public.log_activity(v_var.language_id, case when p_hidden then 'variant_hidden' else 'variant_restored' end,
    jsonb_build_object('key', v_var.string_key, 'variant_id', p_variant));
  if p_hidden then
    perform public.notify_user(v_var.author_id, 'variant_hidden',
      jsonb_build_object('language_id', v_var.language_id, 'key', v_var.string_key, 'reason', p_reason));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Votes
-- ---------------------------------------------------------------------------
-- p_value: 1 up, -1 down, 0 remove. Idempotent.
create function public.cast_vote(p_variant uuid, p_value smallint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_var public.variants;
  v_changed integer := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_value not in (-1, 0, 1) then
    raise exception 'invalid_value';
  end if;
  select * into v_var from public.variants where id = p_variant;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.can_vote(v_var.language_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_var.status <> 'active' then
    raise exception 'variant_unavailable';
  end if;
  if v_var.author_id = auth.uid() then
    raise exception 'own_variant';
  end if;
  perform public.check_rate_limit('vote', 300, interval '1 hour');

  if p_value = 0 then
    delete from public.votes where variant_id = p_variant and user_id = auth.uid();
  else
    insert into public.votes (variant_id, user_id, language_id, value)
    values (p_variant, auth.uid(), v_var.language_id, p_value)
    on conflict (variant_id, user_id) do update set value = excluded.value, updated_at = now()
    where public.votes.value <> excluded.value;
    -- XP: voter earns once per variant (daily cap); author earns for each upvote (capped per variant).
    if (select count(*) from public.xp_events where user_id = auth.uid() and kind = 'vote' and created_at > now() - interval '1 day') < 30 then
      perform public.award_xp(auth.uid(), v_var.language_id, 'vote', p_variant::text, 10);
    end if;
    if p_value = 1 and (select count(*) from public.xp_events where user_id = v_var.author_id and kind = 'upvote' and ref like p_variant::text || ':%') < 20 then
      perform public.award_xp(v_var.author_id, v_var.language_id, 'upvote', p_variant::text || ':' || auth.uid()::text, 2);
    end if;
  end if;

  select * into v_var from public.variants where id = p_variant;
  return jsonb_build_object('up', v_var.up, 'down', v_var.down, 'wilson', v_var.wilson, 'my_vote', nullif(p_value, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- Winner selection (maintainers)
-- ---------------------------------------------------------------------------
-- p_variant null clears a manual choice and hands the string back to the auto policy.
create function public.select_variant(p_language uuid, p_key text, p_variant uuid, p_mode text default 'manual', p_version integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_state public.string_state;
  v_lang public.languages;
begin
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_lang from public.languages where id = p_language;
  if v_lang.status = 'archived' then
    raise exception 'language_archived' using errcode = '42501';
  end if;
  if not exists (select 1 from public.catalog_strings where game_id = v_lang.game_id and key = p_key) then
    raise exception 'unknown_string';
  end if;
  insert into public.string_state (language_id, string_key, game_id) values (p_language, p_key, v_lang.game_id)
  on conflict (language_id, string_key) do nothing;
  select * into v_state from public.string_state where language_id = p_language and string_key = p_key for update;
  if p_version is not null and p_version <> v_state.version then
    raise exception 'version_conflict' using errcode = '40001';
  end if;

  if p_variant is null then
    update public.string_state set selection_mode = 'auto', selected_variant_id = null, version = version + 1, updated_at = now()
     where language_id = p_language and string_key = p_key;
    perform public.refresh_string_state(p_language, p_key);
  else
    if p_mode not in ('manual', 'locked') then
      raise exception 'invalid_mode';
    end if;
    if not exists (select 1 from public.variants where id = p_variant and language_id = p_language and string_key = p_key and status = 'active') then
      raise exception 'variant_unavailable';
    end if;
    update public.string_state
       set selected_variant_id = p_variant, selection_mode = p_mode, version = version + 1, updated_at = now()
     where language_id = p_language and string_key = p_key;
    if v_state.selected_variant_id is distinct from p_variant then
      perform public.on_variant_selected(p_language, p_key, p_variant);
    end if;
  end if;

  select * into v_state from public.string_state where language_id = p_language and string_key = p_key;
  return jsonb_build_object('selected_variant_id', v_state.selected_variant_id, 'mode', v_state.selection_mode, 'version', v_state.version);
end;
$$;

-- ---------------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------------
create function public.add_comment(p_language uuid, p_key text, p_body text, p_variant uuid default null, p_parent uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_lang public.languages;
  v_body text := btrim(p_body);
  v_id uuid;
  v_variant_author uuid;
  v_parent_author uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into v_lang from public.languages where id = p_language;
  if not found or not public.can_vote(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.catalog_strings where game_id = v_lang.game_id and key = p_key) then
    raise exception 'unknown_string';
  end if;
  if char_length(v_body) not between 1 and 2000 then
    raise exception 'invalid_body';
  end if;
  if p_variant is not null then
    select author_id into v_variant_author from public.variants where id = p_variant and language_id = p_language and string_key = p_key;
    if not found then
      raise exception 'not_found';
    end if;
  end if;
  if p_parent is not null then
    select author_id into v_parent_author from public.comments where id = p_parent and language_id = p_language and string_key = p_key;
    if not found then
      raise exception 'not_found';
    end if;
  end if;
  perform public.check_rate_limit('comment', 30, interval '10 minutes');
  insert into public.comments (language_id, string_key, variant_id, parent_id, author_id, body)
  values (p_language, p_key, p_variant, p_parent, auth.uid(), v_body)
  returning id into v_id;
  perform public.notify_user(v_variant_author, 'comment', jsonb_build_object('language_id', p_language, 'key', p_key, 'comment_id', v_id));
  if v_parent_author is distinct from v_variant_author then
    perform public.notify_user(v_parent_author, 'comment_reply', jsonb_build_object('language_id', p_language, 'key', p_key, 'comment_id', v_id));
  end if;
  return jsonb_build_object('id', v_id);
end;
$$;

create function public.edit_comment(p_comment uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if char_length(btrim(p_body)) not between 1 and 2000 then
    raise exception 'invalid_body';
  end if;
  update public.comments set body = btrim(p_body), edited_at = now()
   where id = p_comment and author_id = auth.uid() and status = 'active';
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

create function public.delete_comment(p_comment uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.comments;
begin
  select * into v_c from public.comments where id = p_comment and status <> 'deleted';
  if not found then
    raise exception 'not_found';
  end if;
  if v_c.author_id is distinct from auth.uid() and not public.can_manage_language(v_c.language_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.comments set status = 'deleted' where id = p_comment;
end;
$$;

-- ---------------------------------------------------------------------------
-- Glossary
-- ---------------------------------------------------------------------------
create function public.upsert_glossary_term(p_language uuid, p_source text, p_target text, p_note text default null, p_case boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.glossary_terms (language_id, source_term, target_term, note, case_sensitive, created_by)
  values (p_language, btrim(p_source), btrim(p_target), nullif(btrim(coalesce(p_note, '')), ''), coalesce(p_case, false), auth.uid())
  on conflict (language_id, lower(source_term)) do update
    set source_term = excluded.source_term, target_term = excluded.target_term, note = excluded.note, case_sensitive = excluded.case_sensitive
  returning id into v_id;
  return v_id;
end;
$$;

create function public.delete_glossary_term(p_term uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_lang uuid;
begin
  select language_id into v_lang from public.glossary_terms where id = p_term;
  if v_lang is null then
    raise exception 'not_found';
  end if;
  if not public.can_manage_language(v_lang) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.glossary_terms where id = p_term;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports and moderation
-- ---------------------------------------------------------------------------
create function public.report_content(p_type text, p_target uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_lang uuid;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_type = 'variant' then
    select language_id into v_lang from public.variants where id = p_target;
  elsif p_type = 'comment' then
    select language_id into v_lang from public.comments where id = p_target;
  else
    raise exception 'invalid_type';
  end if;
  if v_lang is null or not public.can_view_language(v_lang) then
    raise exception 'not_found';
  end if;
  perform public.check_rate_limit('report', 20, interval '1 day');
  insert into public.reports (language_id, reporter_id, target_type, target_id, reason)
  values (v_lang, auth.uid(), p_type, p_target, btrim(p_reason))
  returning id into v_id;
  perform public.log_activity(v_lang, 'report_created', jsonb_build_object('report_id', v_id, 'target_type', p_type));
  return v_id;
exception when unique_violation then
  raise exception 'already_reported';
end;
$$;

create function public.list_reports(p_language uuid, p_status text default 'open') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'target_type', r.target_type, 'target_id', r.target_id, 'reason', r.reason, 'status', r.status,
      'created_at', r.created_at, 'resolution', r.resolution,
      'reporter', (select jsonb_build_object('handle', p.handle, 'display_name', p.display_name) from public.profiles p where p.id = r.reporter_id),
      'string_key', coalesce(v.string_key, c.string_key),
      'content', coalesce(v.text, c.body),
      'content_status', coalesce(v.status, c.status),
      'content_author', (select jsonb_build_object('handle', p.handle, 'display_name', p.display_name) from public.profiles p where p.id = coalesce(v.author_id, c.author_id))
    ) order by r.created_at)
    from public.reports r
    left join public.variants v on r.target_type = 'variant' and v.id = r.target_id
    left join public.comments c on r.target_type = 'comment' and c.id = r.target_id
    where r.language_id = p_language and (p_status = 'all' or r.status = p_status)
  ), '[]'::jsonb);
end;
$$;

-- p_action: 'dismiss' (no problem), 'hide' (hide the content), 'resolve' (handled elsewhere).
create function public.resolve_report(p_report uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_r public.reports;
begin
  select * into v_r from public.reports where id = p_report and status = 'open' for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.can_manage_language(v_r.language_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_action not in ('dismiss', 'hide', 'resolve') then
    raise exception 'invalid_action';
  end if;
  if p_action = 'hide' then
    if v_r.target_type = 'variant' then
      perform public.set_variant_hidden(v_r.target_id, true, p_note);
    else
      update public.comments set status = 'hidden' where id = v_r.target_id;
    end if;
  end if;
  update public.reports
     set status = case when p_action = 'dismiss' then 'dismissed' else 'resolved' end,
         resolver_id = auth.uid(), resolution = nullif(btrim(coalesce(p_note, '')), ''), resolved_at = now()
   where id = p_report;
  perform public.notify_user(v_r.reporter_id, 'report_resolved', jsonb_build_object('language_id', v_r.language_id, 'action', p_action));
end;
$$;

-- ---------------------------------------------------------------------------
-- Statistics
-- ---------------------------------------------------------------------------
create function public.language_progress(p_language uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_game uuid;
begin
  if not public.can_view_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select game_id into v_game from public.languages where id = p_language;
  return jsonb_build_object(
    'total', (select count(*) from public.catalog_strings where game_id = v_game),
    'with_variants', (select count(*) from public.string_state where language_id = p_language and variant_count > 0),
    'selected', (select count(*) from public.string_state where language_id = p_language and selected_variant_id is not null),
    'locked', (select count(*) from public.string_state where language_id = p_language and selection_mode = 'locked'),
    'variants', (select count(*) from public.variants where language_id = p_language and status = 'active'),
    'contributors', (select count(distinct author_id) from public.variants where language_id = p_language and status = 'active'),
    'by_scene', coalesce((
      select jsonb_agg(jsonb_build_object('name', q.scene, 'total', q.total, 'with_variants', q.with_variants, 'selected', q.selected) order by q.scene)
      from (
        select c.scene, count(*) as total,
               count(*) filter (where s.variant_count > 0) as with_variants,
               count(*) filter (where s.selected_variant_id is not null) as selected
        from public.catalog_strings c
        left join public.string_state s on s.language_id = p_language and s.string_key = c.key
        where c.game_id = v_game group by c.scene
      ) q), '[]'::jsonb),
    'by_chapter', coalesce((
      select jsonb_agg(jsonb_build_object('name', q.chapter, 'total', q.total, 'with_variants', q.with_variants, 'selected', q.selected) order by q.chapter)
      from (
        select c.chapter, count(*) as total,
               count(*) filter (where s.variant_count > 0) as with_variants,
               count(*) filter (where s.selected_variant_id is not null) as selected
        from public.catalog_strings c
        left join public.string_state s on s.language_id = p_language and s.string_key = c.key
        where c.game_id = v_game group by c.chapter
      ) q), '[]'::jsonb),
    'top_contributors', coalesce((
      select jsonb_agg(jsonb_build_object('handle', q.handle, 'display_name', q.display_name, 'avatar_url', q.avatar_url, 'variants', q.variants, 'wins', q.wins) order by q.wins desc, q.variants desc)
      from (
        select p.handle, p.display_name, p.avatar_url, count(*) as variants,
               count(*) filter (where s.selected_variant_id = v.id) as wins
        from public.variants v
        join public.profiles p on p.id = v.author_id
        left join public.string_state s on s.language_id = v.language_id and s.string_key = v.string_key
        where v.language_id = p_language and v.status = 'active'
        group by p.handle, p.display_name, p.avatar_url order by 5 desc, 4 desc limit 10
      ) q), '[]'::jsonb)
  );
end;
$$;

create function public.get_leaderboard(p_language uuid default null, p_period text default 'all', p_limit integer default 25) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_language is not null and not public.can_view_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('handle', q.handle, 'display_name', q.display_name, 'avatar_url', q.avatar_url, 'xp', q.xp) order by q.xp desc, q.handle)
    from (
      select p.handle, p.display_name, p.avatar_url, sum(x.points)::integer as xp
      from public.xp_events x
      join public.profiles p on p.id = x.user_id and p.deleted_at is null and p.banned_at is null
      where (p_language is null or x.language_id = p_language)
        and (p_language is not null or x.language_id is null or public.can_view_language(x.language_id))
        and (p_period <> 'week' or x.created_at > now() - interval '7 days')
      group by p.handle, p.display_name, p.avatar_url
      having sum(x.points) > 0
      order by 4 desc, 1 limit least(greatest(p_limit, 1), 100)
    ) q), '[]'::jsonb);
end;
$$;

create function public.recent_activity(p_language uuid, p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_view_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'type', a.type, 'payload', a.payload, 'created_at', a.created_at,
      'actor', (select jsonb_build_object('handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url) from public.profiles p where p.id = a.actor_id)
    ) order by a.id desc)
    from (
      select * from public.activity_events
      where language_id = p_language and type in ('variant_created', 'variant_selected', 'milestone', 'contributor_joined', 'language_public', 'publish_pr_opened', 'publish_merged')
      order by id desc limit least(greatest(p_limit, 1), 100)
    ) a), '[]'::jsonb);
end;
$$;

revoke all on function
  public.language_overview(uuid), public.string_detail(uuid, text), public.variant_history(uuid),
  public.submit_variant(uuid, text, text, text), public.delete_variant(uuid), public.set_variant_hidden(uuid, boolean, text),
  public.cast_vote(uuid, smallint), public.select_variant(uuid, text, uuid, text, integer),
  public.add_comment(uuid, text, text, uuid, uuid), public.edit_comment(uuid, text), public.delete_comment(uuid),
  public.upsert_glossary_term(uuid, text, text, text, boolean), public.delete_glossary_term(uuid),
  public.report_content(text, uuid, text), public.list_reports(uuid, text), public.resolve_report(uuid, text, text),
  public.language_progress(uuid), public.get_leaderboard(uuid, text, integer), public.recent_activity(uuid, integer)
from public, anon, authenticated;

grant execute on function
  public.language_overview(uuid), public.string_detail(uuid, text), public.language_progress(uuid),
  public.get_leaderboard(uuid, text, integer), public.recent_activity(uuid, integer)
to anon, authenticated;
grant execute on function
  public.variant_history(uuid), public.submit_variant(uuid, text, text, text), public.delete_variant(uuid),
  public.set_variant_hidden(uuid, boolean, text), public.cast_vote(uuid, smallint),
  public.select_variant(uuid, text, uuid, text, integer), public.add_comment(uuid, text, text, uuid, uuid),
  public.edit_comment(uuid, text), public.delete_comment(uuid), public.upsert_glossary_term(uuid, text, text, text, boolean),
  public.delete_glossary_term(uuid), public.report_content(text, uuid, text), public.list_reports(uuid, text),
  public.resolve_report(uuid, text, text)
to authenticated;
