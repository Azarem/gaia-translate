-- Discord outbox fan-out, email digests and their service-role helpers.

-- Which events an integration receives when its `events` list is empty.
create function public.discord_default_events(p_scope text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_scope
    when 'moderation' then array['report_created']
    when 'language' then array['variant_created', 'variant_selected', 'milestone', 'contributor_joined', 'language_public', 'language_frozen', 'publish_pr_opened', 'publish_merged', 'digest']
    else array['milestone', 'language_public', 'publish_merged']
  end;
$$;

-- Every activity event is copied into the outbox of each matching, enabled integration.
create function public.trg_activity_to_outbox() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  d record;
  v_lang record;
  v_actor record;
  v_payload jsonb;
begin
  if new.language_id is null then
    return null;
  end if;
  select l.id, l.code, l.name, l.visibility, g.slug as game into v_lang
    from public.languages l join public.games g on g.id = l.game_id where l.id = new.language_id;
  if v_lang.id is null then
    return null;
  end if;
  select handle, display_name into v_actor from public.profiles where id = new.actor_id;
  v_payload := jsonb_build_object(
    'activity_id', new.id, 'type', new.type, 'data', new.payload,
    'language', jsonb_build_object('id', v_lang.id, 'code', v_lang.code, 'name', v_lang.name, 'game', v_lang.game),
    'actor', case when v_actor.handle is null then null else jsonb_build_object('handle', v_actor.handle, 'display_name', v_actor.display_name) end);

  for d in
    select i.id, i.scope, i.language_id
    from public.discord_integrations i
    where i.enabled
      and (
        (i.scope = 'language' and i.language_id = new.language_id)
        or (i.scope = 'game' and i.game_id = new.game_id)
        or i.scope = 'global'
        or i.scope = 'moderation'
      )
      -- Private languages never leak into game-wide or global channels.
      and (i.scope in ('language', 'moderation') or v_lang.visibility = 'public')
      and new.type = any (case when cardinality(i.events) = 0 then public.discord_default_events(i.scope) else i.events end)
      and (i.scope <> 'moderation' or new.type = 'report_created')
  loop
    insert into public.discord_outbox (integration_id, language_id, event_type, payload, dedupe_key)
    values (d.id, new.language_id, new.type, v_payload,
            case when new.type = 'milestone' then 'milestone:' || new.language_id::text || ':' || (new.payload ->> 'pct') end)
    on conflict do nothing;
  end loop;
  return null;
end;
$$;
create trigger activity_to_outbox after insert on public.activity_events
  for each row execute function public.trg_activity_to_outbox();

-- ---------------------------------------------------------------------------
-- Dispatcher support (service_role only)
-- ---------------------------------------------------------------------------
-- Leases a batch of due messages for 2 minutes and returns them with their webhook URL.
create function public.discord_pending(p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ids bigint[];
begin
  select array_agg(q.id) into v_ids from (
    select o.id from public.discord_outbox o
    join public.discord_integrations i on i.id = o.integration_id and i.enabled and i.webhook_secret_id is not null
    where o.status in ('pending', 'failed') and o.next_attempt_at <= now()
    order by o.id limit least(greatest(p_limit, 1), 200)
    for update of o skip locked
  ) q;
  if v_ids is null then
    return '[]'::jsonb;
  end if;
  update public.discord_outbox set attempts = attempts + 1, next_attempt_at = now() + interval '2 minutes'
   where id = any (v_ids);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'integration_id', o.integration_id, 'scope', i.scope, 'label', i.label, 'event_type', o.event_type,
      'payload', o.payload, 'attempts', o.attempts, 'created_at', o.created_at, 'language_id', o.language_id,
      'webhook', (select s.decrypted_secret from vault.decrypted_secrets s where s.id = i.webhook_secret_id)
    ) order by o.id)
    from public.discord_outbox o join public.discord_integrations i on i.id = o.integration_id
    where o.id = any (v_ids)), '[]'::jsonb);
end;
$$;

-- p_results: [{ id, ok, retry_after_s?, error?, fatal? }]
create function public.discord_report(p_results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  o public.discord_outbox;
  v_delay integer;
begin
  for r in select * from jsonb_array_elements(p_results) loop
    select * into o from public.discord_outbox where id = (r ->> 'id')::bigint for update;
    if not found then
      continue;
    end if;
    if (r ->> 'ok')::boolean then
      update public.discord_outbox set status = 'sent', sent_at = now(), last_error = null where id = o.id;
      update public.discord_integrations set last_error = null where id = o.integration_id and last_error is not null;
    elsif coalesce((r ->> 'fatal')::boolean, false) or o.attempts >= 8 then
      update public.discord_outbox set status = 'dead', last_error = left(r ->> 'error', 500) where id = o.id;
      update public.discord_integrations
         set last_error = left(r ->> 'error', 500),
             enabled = case when coalesce((r ->> 'fatal')::boolean, false) then false else enabled end
       where id = o.integration_id;
    else
      v_delay := greatest(coalesce((r ->> 'retry_after_s')::integer, 0), least(30 * (2 ^ o.attempts)::integer, 3600));
      update public.discord_outbox
         set status = 'failed', last_error = left(r ->> 'error', 500), next_attempt_at = now() + make_interval(secs => v_delay)
       where id = o.id;
    end if;
  end loop;
end;
$$;

-- Weekly progress post for integrations that subscribed to `digest`.
create function public.enqueue_discord_digests() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  d record;
  n integer := 0;
  v_stats jsonb;
  v_week text := to_char(now(), 'IYYY-"W"IW');
begin
  for d in
    select i.id as integration_id, l.id as language_id, l.code, l.name, g.slug as game, l.game_id
    from public.discord_integrations i
    join public.languages l on (
         (i.scope = 'language' and l.id = i.language_id and l.status in ('draft', 'active'))
      or (i.scope = 'game' and l.game_id = i.game_id and l.visibility = 'public' and l.status = 'active')
      or (i.scope = 'global' and l.visibility = 'public' and l.status = 'active'))
    join public.games g on g.id = l.game_id
    where i.enabled
      and 'digest' = any (case when cardinality(i.events) = 0 then public.discord_default_events(i.scope) else i.events end)
  loop
    select jsonb_build_object(
      'coverage', public.language_coverage(d.language_id),
      'new_variants', (select count(*) from public.variants v where v.language_id = d.language_id and v.created_at > now() - interval '7 days' and v.status = 'active'),
      'new_winners', (select count(*) from public.activity_events a where a.language_id = d.language_id and a.type = 'variant_selected' and a.created_at > now() - interval '7 days'),
      'contributors', (select count(distinct v.author_id) from public.variants v where v.language_id = d.language_id and v.created_at > now() - interval '7 days'),
      'top', coalesce((select jsonb_agg(jsonb_build_object('display_name', q.display_name, 'handle', q.handle, 'xp', q.xp))
                       from (select p.display_name, p.handle, sum(x.points) as xp from public.xp_events x join public.profiles p on p.id = x.user_id
                             where x.language_id = d.language_id and x.created_at > now() - interval '7 days'
                             group by p.display_name, p.handle order by 3 desc limit 3) q), '[]'::jsonb))
      into v_stats;
    if (v_stats ->> 'new_variants')::integer = 0 and (v_stats ->> 'new_winners')::integer = 0 then
      continue;
    end if;
    insert into public.discord_outbox (integration_id, language_id, event_type, payload, dedupe_key)
    values (d.integration_id, d.language_id, 'digest',
      jsonb_build_object('type', 'digest', 'data', v_stats,
        'language', jsonb_build_object('id', d.language_id, 'code', d.code, 'name', d.name, 'game', d.game)),
      'digest:' || d.language_id::text || ':' || v_week)
    on conflict do nothing;
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function public.purge_housekeeping() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.rate_limit_hits where at < now() - interval '2 days';
  delete from public.discord_outbox where status in ('sent', 'dead') and created_at < now() - interval '14 days';
  delete from public.notifications where read_at is not null and read_at < now() - interval '60 days';
  delete from public.notifications where created_at < now() - interval '180 days';
  delete from public.activity_events where created_at < now() - interval '365 days';
end;
$$;

-- ---------------------------------------------------------------------------
-- Email digests (service_role): one mail per user summarising unread notifications.
-- ---------------------------------------------------------------------------
create function public.email_digest_pending(p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', q.user_id, 'email', q.email, 'handle', q.handle, 'display_name', q.display_name,
      'ids', q.ids, 'items', q.items))
    from (
      select n.user_id, u.email::text as email, p.handle, p.display_name,
             array_agg(n.id order by n.id) as ids,
             jsonb_agg(jsonb_build_object('type', n.type, 'payload', n.payload, 'created_at', n.created_at) order by n.id) as items
      from public.notifications n
      join public.profile_settings s on s.user_id = n.user_id and coalesce((s.notify_prefs ->> 'email_digest')::boolean, false)
      join public.profiles p on p.id = n.user_id and p.deleted_at is null and p.banned_at is null
      join auth.users u on u.id = n.user_id and u.email is not null
      where n.read_at is null and n.emailed_at is null and n.created_at < now() - interval '1 hour'
      group by n.user_id, u.email, p.handle, p.display_name
      limit least(greatest(p_limit, 1), 500)
    ) q), '[]'::jsonb);
end;
$$;

create function public.email_digest_mark(p_ids bigint[]) returns void
language sql security definer set search_path = '' as $$
  update public.notifications set emailed_at = now() where id = any (p_ids);
$$;

revoke all on function
  public.discord_default_events(text), public.discord_pending(integer), public.discord_report(jsonb),
  public.enqueue_discord_digests(), public.purge_housekeeping(), public.email_digest_pending(integer), public.email_digest_mark(bigint[])
from public, anon, authenticated;
grant execute on function
  public.discord_pending(integer), public.discord_report(jsonb), public.enqueue_discord_digests(),
  public.purge_housekeeping(), public.email_digest_pending(integer), public.email_digest_mark(bigint[])
to service_role;
