-- Access helpers, row level security and grants.
-- Convention: tables are read through RLS policies; every write goes through a SECURITY DEFINER RPC
-- (see 0004) so counters, XP, rate limits and activity events cannot be bypassed.

-- Start from a clean slate: nothing is granted unless listed below.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helper functions (used by policies and RPCs)
-- ---------------------------------------------------------------------------
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.banned_at is null);
$$;

create function public.is_banned() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and (p.banned_at is not null or p.deleted_at is not null));
$$;

create function public.member_role(p_language uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.language_members m
  where m.language_id = p_language and m.user_id = auth.uid() and m.state = 'active';
$$;

create function public.can_view_language(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.languages l
    where l.id = p_language
      and (l.visibility in ('public', 'unlisted') or public.member_role(l.id) is not null or public.is_admin())
  );
$$;

create function public.can_manage_language(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.member_role(p_language) in ('owner', 'maintainer'), false) or public.is_admin();
$$;

-- May submit variants / edit own variant / comment.
create function public.can_contribute(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and not public.is_banned()
    and exists (
      select 1 from public.languages l
      where l.id = p_language
        and l.status in ('draft', 'active')
        and (
          (l.visibility in ('public', 'unlisted') and public.member_role(l.id) is distinct from 'viewer')
          or public.member_role(l.id) in ('owner', 'maintainer', 'contributor')
        )
    );
$$;

-- May vote (still allowed while a language is frozen).
create function public.can_vote(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and not public.is_banned()
    and exists (
      select 1 from public.languages l
      where l.id = p_language
        and l.status <> 'archived'
        and (
          (l.visibility in ('public', 'unlisted') and public.member_role(l.id) is distinct from 'viewer')
          or public.member_role(l.id) in ('owner', 'maintainer', 'contributor')
        )
    );
$$;

revoke all on function public.is_admin(), public.is_banned(), public.member_role(uuid), public.can_view_language(uuid),
  public.can_manage_language(uuid), public.can_contribute(uuid), public.can_vote(uuid) from public;
grant execute on function public.is_admin(), public.is_banned(), public.member_role(uuid), public.can_view_language(uuid),
  public.can_manage_language(uuid), public.can_contribute(uuid), public.can_vote(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.profile_settings enable row level security;
alter table public.games enable row level security;
alter table public.catalog_strings enable row level security;
alter table public.languages enable row level security;
alter table public.language_members enable row level security;
alter table public.variants enable row level security;
alter table public.variant_revisions enable row level security;
alter table public.votes enable row level security;
alter table public.string_state enable row level security;
alter table public.comments enable row level security;
alter table public.glossary_terms enable row level security;
alter table public.reports enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_events enable row level security;
alter table public.xp_events enable row level security;
alter table public.rate_limit_hits enable row level security;
alter table public.milestones_reached enable row level security;
alter table public.publish_jobs enable row level security;
alter table public.discord_integrations enable row level security;
alter table public.discord_outbox enable row level security;

-- profiles: public (columns limited by grants), users edit their own display fields.
create policy profiles_read on public.profiles for select to anon, authenticated using (true);
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid() and deleted_at is null) with check (id = auth.uid());
grant select (id, handle, display_name, avatar_url, bio, xp, role, created_at, deleted_at) on public.profiles to anon, authenticated;
grant update (handle, display_name, bio, avatar_url) on public.profiles to authenticated;

-- Read-only for the owner; changes go through update_my_settings / complete_onboarding / sync_identities
-- (discord_id and github_login come from verified identities and must not be user-writable).
create policy profile_settings_own on public.profile_settings for select to authenticated
  using (user_id = auth.uid());
grant select on public.profile_settings to authenticated;

create policy games_read on public.games for select to anon, authenticated using (true);
grant select on public.games to anon, authenticated;

create policy catalog_read on public.catalog_strings for select to anon, authenticated using (true);
grant select (game_id, key, scene, area, chapter, kind, actor) on public.catalog_strings to anon, authenticated;

create policy languages_read on public.languages for select to anon, authenticated using (public.can_view_language(id));
grant select on public.languages to anon, authenticated;

create policy members_read on public.language_members for select to anon, authenticated
  using (
    user_id = auth.uid()
    or public.can_manage_language(language_id)
    or (state = 'active' and public.can_view_language(language_id))
  );
grant select on public.language_members to anon, authenticated;

create policy variants_read on public.variants for select to anon, authenticated
  using (
    public.can_view_language(language_id)
    and (status = 'active' or author_id = auth.uid() or public.can_manage_language(language_id))
  );
grant select on public.variants to anon, authenticated;

-- variant_revisions: no policy (RPC only).

create policy votes_read_own on public.votes for select to authenticated using (user_id = auth.uid());
grant select on public.votes to authenticated;

create policy string_state_read on public.string_state for select to anon, authenticated
  using (public.can_view_language(language_id));
grant select on public.string_state to anon, authenticated;

create policy comments_read on public.comments for select to anon, authenticated
  using (
    public.can_view_language(language_id)
    and (status = 'active' or author_id = auth.uid() or public.can_manage_language(language_id))
  );
grant select on public.comments to anon, authenticated;

create policy glossary_read on public.glossary_terms for select to anon, authenticated using (public.can_view_language(language_id));
grant select on public.glossary_terms to anon, authenticated;

create policy reports_read on public.reports for select to authenticated
  using (reporter_id = auth.uid() or public.can_manage_language(language_id));
grant select on public.reports to authenticated;

create policy notifications_own on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_mark_read on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete_own on public.notifications for delete to authenticated using (user_id = auth.uid());
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy activity_read on public.activity_events for select to anon, authenticated
  using (language_id is not null and public.can_view_language(language_id));
grant select on public.activity_events to anon, authenticated;

create policy xp_read_own on public.xp_events for select to authenticated using (user_id = auth.uid());
grant select on public.xp_events to authenticated;

create policy milestones_read on public.milestones_reached for select to anon, authenticated
  using (public.can_view_language(language_id));
grant select on public.milestones_reached to anon, authenticated;

create policy publish_jobs_read on public.publish_jobs for select to anon, authenticated
  using (public.can_view_language(language_id));
grant select (id, language_id, requested_by, approved_by, status, bundle_hash, stats, branch, pr_number, pr_url, commit_sha, error, created_at, updated_at)
  on public.publish_jobs to anon, authenticated;

create policy discord_integrations_read on public.discord_integrations for select to authenticated
  using (
    (scope = 'language' and public.can_manage_language(language_id))
    or (scope <> 'language' and public.is_admin())
  );
grant select (id, scope, game_id, language_id, label, events, enabled, last_error, created_at) on public.discord_integrations to authenticated;

-- rate_limit_hits, discord_outbox: no policies, no grants (service role and SECURITY DEFINER functions only).
