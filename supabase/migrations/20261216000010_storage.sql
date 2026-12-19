-- Private bucket for publish artifacts (the exact bundle that was pushed for each publish job).
-- Only the service role writes and reads it; guarded so plain Postgres can run the migration chain.
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'storage.buckets not found; skipping publish-artifacts bucket';
    return;
  end if;
  insert into storage.buckets (id, name, public) values ('publish-artifacts', 'publish-artifacts', false)
  on conflict (id) do nothing;
end;
$$;
