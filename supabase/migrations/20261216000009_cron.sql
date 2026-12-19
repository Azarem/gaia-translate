-- Scheduled jobs. Requires pg_cron and pg_net (both available on Supabase; enable them in Database > Extensions).
-- Edge Functions are invoked with the service role key stored in Vault under the name `service_role_key`,
-- and the project URL under `project_url` (see docs/infra-setup.md). The block is skipped when the extensions
-- are missing so local test databases can run the migration chain.

do $$
begin
  if not exists (select 1 from pg_available_extensions where name in ('pg_cron')) or
     not exists (select 1 from pg_available_extensions where name in ('pg_net')) then
    raise notice 'pg_cron / pg_net unavailable; scheduled jobs not created';
    return;
  end if;
  create extension if not exists pg_cron;
  create extension if not exists pg_net with schema extensions;
end;
$$;

create function public.invoke_edge_function(p_name text, p_body jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or v_key is null then
    raise warning 'invoke_edge_function: vault secrets project_url / service_role_key are not configured';
    return;
  end if;
  perform net.http_post(
    url := v_url || '/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := p_body);
end;
$$;
revoke all on function public.invoke_edge_function(text, jsonb) from public, anon, authenticated;

-- Re-kick publish jobs whose first invocation was lost.
create function public.kick_publish_jobs() returns void
language plpgsql security definer set search_path = '' as $$
declare
  j record;
begin
  for j in select id from public.publish_jobs
           where status = 'queued' and updated_at < now() - interval '1 minute'
              or status = 'running' and updated_at < now() - interval '10 minutes'
           limit 5 loop
    perform public.invoke_edge_function('publish-language', jsonb_build_object('job_id', j.id));
  end loop;
end;
$$;
revoke all on function public.kick_publish_jobs() from public, anon, authenticated;

do $$
begin
  if to_regnamespace('cron') is null then
    return;
  end if;
  perform cron.schedule('discord-dispatch', '* * * * *',
    $c$select case when exists (select 1 from public.discord_outbox where status in ('pending','failed') and next_attempt_at <= now())
        then public.invoke_edge_function('discord-dispatch') end$c$);
  perform cron.schedule('kick-publish', '*/5 * * * *', 'select public.kick_publish_jobs()');
  perform cron.schedule('discord-digest', '0 16 * * 5', 'select public.enqueue_discord_digests()');
  perform cron.schedule('email-digest', '0 15 * * *', $c$select public.invoke_edge_function('send-digest')$c$);
  perform cron.schedule('housekeeping', '17 3 * * *', 'select public.purge_housekeeping()');
end;
$$;
