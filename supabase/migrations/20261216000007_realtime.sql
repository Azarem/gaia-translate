-- Realtime: curated broadcasts on private per-language topics plus Presence.
--
-- Clients never receive raw table rows. Triggers publish small, already-sanitised payloads (no text for hidden or
-- deleted variants, no private fields) with realtime.send() on topic `lang:{language_id}`; reconnecting clients
-- refetch with string_detail / language_overview, so a missed message is never a correctness problem.
-- Access to topics is decided by RLS on realtime.messages (below).

create function public.topic_language(p_topic text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_topic ~ '^lang:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:presence)?$'
              then substr(p_topic, 6, 36)::uuid end;
$$;
revoke all on function public.topic_language(text) from public;
grant execute on function public.topic_language(text) to anon, authenticated;

create function public.broadcast_language(p_language uuid, p_event text, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(p_payload, p_event, 'lang:' || p_language::text, true);
exception when others then
  -- Realtime is best effort; it must never block a write.
  raise warning 'broadcast failed: %', sqlerrm;
end;
$$;
revoke all on function public.broadcast_language(uuid, text, jsonb) from public, anon, authenticated;

-- Variant created/edited/voted/hidden/deleted.
create function public.trg_rt_variant() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v public.variants := coalesce(new, old);
  p public.profiles;
begin
  select * into p from public.profiles where id = v.author_id;
  perform public.broadcast_language(v.language_id, 'variant', jsonb_build_object(
    'key', v.string_key,
    'variant', jsonb_build_object(
      'id', v.id, 'status', case when tg_op = 'DELETE' then 'deleted' else v.status end,
      'text', case when tg_op <> 'DELETE' and v.status = 'active' then v.text end,
      'note', case when tg_op <> 'DELETE' and v.status = 'active' then v.note end,
      'up', v.up, 'down', v.down, 'wilson', v.wilson, 'revision', v.revision, 'origin', v.origin, 'credit', v.credit,
      'created_at', v.created_at, 'edited_at', v.edited_at, 'author_id', v.author_id,
      'author', case when p.id is null then null else jsonb_build_object(
        'id', p.id, 'handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'xp', p.xp, 'deleted', p.deleted_at is not null) end)));
  return null;
end;
$$;
create trigger rt_variant_insert after insert on public.variants for each row execute function public.trg_rt_variant();
create trigger rt_variant_update after update of text, note, status, up, down, wilson, revision on public.variants
  for each row execute function public.trg_rt_variant();
create trigger rt_variant_delete after delete on public.variants for each row execute function public.trg_rt_variant();

-- Winner / count changes.
create function public.trg_rt_string_state() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.broadcast_language(new.language_id, 'state', jsonb_build_object(
    'key', new.string_key, 'n', new.variant_count, 't', round(new.top_wilson::numeric, 3),
    's', new.selected_variant_id, 'm', new.selection_mode, 'v', new.version));
  return null;
end;
$$;
create trigger rt_string_state_change after insert or update of selected_variant_id, selection_mode, variant_count, top_wilson
  on public.string_state for each row execute function public.trg_rt_string_state();

create function public.trg_rt_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  p public.profiles;
begin
  select * into p from public.profiles where id = new.author_id;
  perform public.broadcast_language(new.language_id, 'comment', jsonb_build_object(
    'key', new.string_key,
    'comment', jsonb_build_object(
      'id', new.id, 'variant_id', new.variant_id, 'parent_id', new.parent_id, 'status', new.status,
      'body', case when new.status = 'active' then new.body end,
      'created_at', new.created_at, 'edited_at', new.edited_at, 'author_id', new.author_id,
      'author', case when p.id is null then null else jsonb_build_object(
        'id', p.id, 'handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'xp', p.xp, 'deleted', p.deleted_at is not null) end)));
  return null;
end;
$$;
create trigger rt_comment_change after insert or update of body, status on public.comments
  for each row execute function public.trg_rt_comment();

-- Language settings, membership and publishing progress.
create function public.trg_rt_language() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.broadcast_language(new.id, 'language', jsonb_build_object(
    'status', new.status, 'visibility', new.visibility, 'version', new.version, 'selection_policy', new.selection_policy));
  return null;
end;
$$;
create trigger rt_language_change after update of status, visibility, selection_policy, style_guide, name, version on public.languages
  for each row when (old.version is distinct from new.version) execute function public.trg_rt_language();

create function public.trg_rt_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m public.language_members := coalesce(new, old);
begin
  if m.state = 'active' or tg_op = 'DELETE' then
    perform public.broadcast_language(m.language_id, 'member', jsonb_build_object(
      'user_id', m.user_id, 'role', case when tg_op = 'DELETE' then null else m.role end, 'removed', tg_op = 'DELETE'));
  end if;
  return null;
end;
$$;
create trigger rt_member_change after insert or update or delete on public.language_members
  for each row execute function public.trg_rt_member();

create function public.trg_rt_publish() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.broadcast_language(new.language_id, 'publish', jsonb_build_object(
    'id', new.id, 'status', new.status, 'pr_url', new.pr_url, 'pr_number', new.pr_number, 'stats', new.stats, 'error', new.error));
  return null;
end;
$$;
create trigger rt_publish_change after insert or update of status, pr_url on public.publish_jobs
  for each row execute function public.trg_rt_publish();

-- ---------------------------------------------------------------------------
-- Topic authorisation (realtime.messages exists on Supabase; guarded so plain Postgres can run the migration)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages not found; skipping topic policies';
    return;
  end if;
  -- Supabase already enables RLS on this table and its owner is not the migration role, so only alter when needed.
  if not (select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass) then
    execute 'alter table realtime.messages enable row level security';
  end if;
  -- Receive broadcasts and presence for languages you may view.
  execute $p$
    create policy lang_topics_read on realtime.messages for select to anon, authenticated
    using (
      extension in ('broadcast', 'presence')
      and public.can_view_language(public.topic_language(realtime.topic()))
    )$p$;
  -- Presence tracking: signed-in members who may vote on the language. Clients can never publish broadcasts.
  execute $p$
    create policy lang_presence_write on realtime.messages for insert to authenticated
    with check (
      extension = 'presence'
      and realtime.topic() like 'lang:%:presence'
      and public.can_vote(public.topic_language(realtime.topic()))
    )$p$;
end;
$$;
