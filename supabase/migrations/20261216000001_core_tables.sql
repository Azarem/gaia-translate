-- Core tables. Row level security and grants are in 0002; business logic in 0003+.

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
-- `id` equals auth.users.id. There is deliberately no foreign key: deleting an account removes the
-- auth user while the anonymised profile row keeps votes and variants attributed to "Former contributor".
create table public.profiles (
  id uuid primary key,
  handle text not null,
  display_name text not null,
  avatar_url text,
  bio text not null default '',
  role text not null default 'user' check (role in ('user', 'admin')),
  xp integer not null default 0 check (xp >= 0),
  banned_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint profiles_handle_format check (handle ~ '^[a-z0-9_]{3,24}$'),
  constraint profiles_bio_length check (char_length(bio) <= 500),
  constraint profiles_display_name_length check (char_length(display_name) between 1 and 40)
);
create unique index profiles_handle_key on public.profiles (handle);

-- Private per-user settings (never exposed to other users).
create table public.profile_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  locale text not null default 'en',
  notify_prefs jsonb not null default '{"inapp": true, "email_digest": false}'::jsonb,
  discord_id text,
  github_login text,
  -- Appear in the credits list of published bundles.
  credit_opt_in boolean not null default true,
  -- False until the user has confirmed handle and display name in the onboarding dialog.
  onboarded boolean not null default false
);

-- ---------------------------------------------------------------------------
-- Games and the thin catalog key table (heavy text ships as static JSON)
-- ---------------------------------------------------------------------------
create table public.games (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,32}$'),
  name text not null,
  repo text not null,
  modules_path text not null default 'modules',
  catalog_version text not null default '',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.catalog_strings (
  game_id uuid not null references public.games (id) on delete cascade,
  key text not null,
  scene text not null,
  area text,
  chapter text not null default 'Unassigned',
  kind text not null default 'dialog' check (kind in ('dialog', 'name', 'menu', 'system')),
  actor text not null,
  -- Original (US) raw text; lets the database enforce the locked control-code skeleton.
  us text not null default '',
  primary key (game_id, key)
);
create index catalog_strings_scene_idx on public.catalog_strings (game_id, scene);
create index catalog_strings_chapter_idx on public.catalog_strings (game_id, chapter);

-- ---------------------------------------------------------------------------
-- Languages and membership
-- ---------------------------------------------------------------------------
create table public.languages (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  code text not null check (code ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'),
  name text not null check (char_length(name) between 2 and 60),
  native_name text,
  description text not null default '' check (char_length(description) <= 2000),
  style_guide text not null default '' check (char_length(style_guide) <= 20000),
  status text not null default 'draft' check (status in ('draft', 'active', 'frozen', 'archived')),
  visibility text not null default 'private' check (visibility in ('private', 'unlisted', 'public')),
  owner_id uuid not null references public.profiles (id),
  selection_policy jsonb not null default '{"mode": "auto", "minNet": 3, "margin": 0.05}'::jsonb,
  fallback_language_id uuid references public.languages (id) on delete set null,
  -- Folder in the game repository that receives published bundles; null disables publishing (reference sets such as `en`).
  publish_target text,
  version integer not null default 1,
  last_published_at timestamptz,
  became_public_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (game_id, code),
  unique (game_id, name)
);
create index languages_owner_idx on public.languages (owner_id);

create table public.language_members (
  language_id uuid not null references public.languages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'maintainer', 'contributor', 'viewer')),
  state text not null default 'active' check (state in ('invited', 'active')),
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (language_id, user_id)
);
create index language_members_user_idx on public.language_members (user_id);

-- ---------------------------------------------------------------------------
-- Variants, votes, per-string state
-- ---------------------------------------------------------------------------
create table public.variants (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages (id) on delete cascade,
  game_id uuid not null,
  string_key text not null,
  author_id uuid references public.profiles (id) on delete set null,
  text text not null check (char_length(text) between 1 and 4000),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'active' check (status in ('active', 'hidden', 'deleted')),
  up integer not null default 0,
  down integer not null default 0,
  net integer generated always as (up - down) stored,
  wilson double precision not null default 0,
  revision integer not null default 1,
  origin text not null default 'user' check (origin in ('user', 'imported')),
  -- Display credit for imported variants and for authors whose account was deleted.
  credit text,
  lint jsonb,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (game_id, string_key) references public.catalog_strings (game_id, key) on delete cascade
);
-- THE rule: one live variant per author, per string, per language. A moderator-hidden variant keeps its
-- slot (status <> 'deleted'), so hiding cannot be used to resubmit; an author deleting their own frees it.
create unique index variants_one_per_author
  on public.variants (language_id, string_key, author_id)
  where status <> 'deleted' and author_id is not null;
create index variants_string_idx on public.variants (language_id, string_key) where status <> 'deleted';
create index variants_author_idx on public.variants (author_id);

create table public.variant_revisions (
  variant_id uuid not null references public.variants (id) on delete cascade,
  revision integer not null,
  text text not null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (variant_id, revision)
);

create table public.votes (
  variant_id uuid not null references public.variants (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  language_id uuid not null references public.languages (id) on delete cascade,
  value smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (variant_id, user_id)
);
create index votes_user_idx on public.votes (user_id, language_id);

create table public.string_state (
  language_id uuid not null references public.languages (id) on delete cascade,
  string_key text not null,
  game_id uuid not null,
  selected_variant_id uuid references public.variants (id) on delete set null,
  selection_mode text not null default 'auto' check (selection_mode in ('auto', 'manual', 'locked')),
  variant_count integer not null default 0,
  top_wilson double precision not null default 0,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (language_id, string_key),
  foreign key (game_id, string_key) references public.catalog_strings (game_id, key) on delete cascade
);
create index string_state_selected_idx on public.string_state (language_id) where selected_variant_id is not null;

-- ---------------------------------------------------------------------------
-- Community: comments, glossary, reports
-- ---------------------------------------------------------------------------
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages (id) on delete cascade,
  string_key text not null,
  variant_id uuid references public.variants (id) on delete cascade,
  parent_id uuid references public.comments (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'active' check (status in ('active', 'hidden', 'deleted')),
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index comments_string_idx on public.comments (language_id, string_key, created_at);

create table public.glossary_terms (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages (id) on delete cascade,
  source_term text not null check (char_length(source_term) between 1 and 80),
  target_term text not null check (char_length(target_term) between 1 and 120),
  note text check (note is null or char_length(note) <= 300),
  case_sensitive boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index glossary_terms_unique on public.glossary_terms (language_id, lower(source_term));

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('variant', 'comment')),
  target_id uuid not null,
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolver_id uuid references public.profiles (id) on delete set null,
  resolution text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index reports_one_open on public.reports (reporter_id, target_type, target_id) where status = 'open';
create index reports_language_idx on public.reports (language_id, status);

-- ---------------------------------------------------------------------------
-- Notifications, activity, XP, rate limiting
-- ---------------------------------------------------------------------------
create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.activity_events (
  id bigint generated always as identity primary key,
  game_id uuid references public.games (id) on delete cascade,
  language_id uuid references public.languages (id) on delete cascade,
  actor_id uuid,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index activity_language_idx on public.activity_events (language_id, created_at desc);
create index activity_created_idx on public.activity_events (created_at desc);

create table public.xp_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  language_id uuid references public.languages (id) on delete set null,
  kind text not null,
  ref text not null,
  points integer not null,
  created_at timestamptz not null default now(),
  unique (user_id, kind, ref)
);
create index xp_events_language_idx on public.xp_events (language_id, created_at);
create index xp_events_user_idx on public.xp_events (user_id, created_at);

create table public.rate_limit_hits (
  user_id uuid not null,
  bucket text not null,
  at timestamptz not null default now()
);
create index rate_limit_hits_idx on public.rate_limit_hits (user_id, bucket, at);

create table public.milestones_reached (
  language_id uuid not null references public.languages (id) on delete cascade,
  pct integer not null,
  reached_at timestamptz not null default now(),
  primary key (language_id, pct)
);

-- ---------------------------------------------------------------------------
-- Publishing
-- ---------------------------------------------------------------------------
create table public.publish_jobs (
  id uuid primary key default gen_random_uuid(),
  language_id uuid not null references public.languages (id) on delete cascade,
  requested_by uuid references public.profiles (id) on delete set null,
  approved_by uuid references public.profiles (id) on delete set null,
  status text not null default 'queued'
    check (status in ('awaiting_approval', 'queued', 'running', 'pr_open', 'merged', 'closed', 'failed')),
  bundle_hash text,
  stats jsonb not null default '{}'::jsonb,
  snapshot jsonb,
  branch text,
  pr_number integer,
  pr_url text,
  commit_sha text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index publish_jobs_language_idx on public.publish_jobs (language_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Discord
-- ---------------------------------------------------------------------------
create table public.discord_integrations (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('global', 'game', 'language', 'moderation')),
  game_id uuid references public.games (id) on delete cascade,
  language_id uuid references public.languages (id) on delete cascade,
  -- Webhook URL is stored in Supabase Vault; only the secret id lives here and it is never selectable by clients.
  webhook_secret_id uuid,
  label text,
  events text[] not null default '{}',
  enabled boolean not null default true,
  last_error text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((scope = 'language') = (language_id is not null))
);
create unique index discord_integrations_language_key on public.discord_integrations (language_id) where language_id is not null;

create table public.discord_outbox (
  id bigint generated always as identity primary key,
  integration_id uuid not null references public.discord_integrations (id) on delete cascade,
  language_id uuid references public.languages (id) on delete cascade,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index discord_outbox_pending_idx on public.discord_outbox (next_attempt_at) where status in ('pending', 'failed');
create unique index discord_outbox_dedupe on public.discord_outbox (integration_id, dedupe_key) where dedupe_key is not null and status = 'pending';
