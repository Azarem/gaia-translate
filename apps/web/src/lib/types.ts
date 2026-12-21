import type { SelectionMode, SelectionPolicy, VariantStatus } from '@gaia-translate/shared';

export type Role = 'owner' | 'maintainer' | 'contributor' | 'viewer';
export type LanguageStatus = 'draft' | 'active' | 'frozen' | 'archived';
export type Visibility = 'private' | 'unlisted' | 'public';

export interface PersonRef {
  id?: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  xp?: number;
  deleted?: boolean;
}

export interface MyProfile {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  bio: string;
  role: 'user' | 'admin';
  xp: number;
  banned: boolean;
  created_at: string;
  unread: number;
  settings: {
    locale: string;
    notify_prefs: { inapp: boolean; email_digest: boolean };
    discord_id: string | null;
    github_login: string | null;
    credit_opt_in: boolean;
    onboarded: boolean;
  };
}

export interface LanguageCard {
  id: string;
  code: string;
  locale: string;
  name: string;
  native_name: string | null;
  description: string;
  status: LanguageStatus;
  visibility: Visibility;
  publish_target: string | null;
  /** Original ROM text: fixed, no owner, not editable or publishable. */
  base: boolean;
  sort_order: number;
  updated_at: string;
  last_published_at: string | null;
  /** Primary owner (null for base languages). */
  owner: Pick<PersonRef, 'handle' | 'display_name' | 'avatar_url'> | null;
  /** Every active owner, primary first. A language can have several owners with the same rights. */
  owners: Pick<PersonRef, 'handle' | 'display_name' | 'avatar_url'>[];
  my_role: Role | null;
  total: number;
  with_variants: number;
  selected: number;
  contributors: number;
}

export interface Language {
  id: string;
  game_id: string;
  game_slug: string;
  /** Unique URL slug of the set within its game. */
  code: string;
  /** BCP 47 tag of the language the set is written in; picks the game font. */
  locale: string;
  /** The set's own `[TPL:n]` template list, or null for the original one. */
  templates: string[] | null;
  /** The list the set publishes and previews with: its own, otherwise the original. */
  templates_effective?: string[];
  name: string;
  native_name: string | null;
  description: string;
  style_guide: string;
  status: LanguageStatus;
  visibility: Visibility;
  owner_id: string | null;
  base: boolean;
  selection_policy: SelectionPolicy;
  fallback_language_id: string | null;
  publish_target: string | null;
  version: number;
  last_published_at: string | null;
  my_role: Role | null;
  created_at: string;
  updated_at: string;
}

/** One language's current variant for a string (`string_board`). */
export interface BoardCard {
  id: string;
  code: string;
  locale: string;
  name: string;
  native_name: string | null;
  base: boolean;
  sort_order: number;
  status: LanguageStatus;
  variant: {
    id: string;
    text: string;
    up: number;
    down: number;
    wilson: number;
    updated_at: string;
    selected: boolean;
    author: string | null;
    handle: string | null;
  } | null;
}

/** Compact per-string state (see language_overview). */
export interface OverviewRow {
  k: string;
  n: number;
  t: number;
  s: string | null;
  m: SelectionMode;
  v: number;
  mine?: boolean;
  unv?: boolean;
}

export interface VariantDto {
  id: string;
  text: string | null;
  note: string | null;
  status: VariantStatus;
  up: number;
  down: number;
  wilson: number;
  revision: number;
  origin: 'user' | 'imported';
  credit: string | null;
  created_at: string;
  edited_at: string | null;
  author_id: string | null;
  author: PersonRef | null;
  my_vote?: number | null;
}

export interface CommentDto {
  id: string;
  variant_id: string | null;
  parent_id: string | null;
  body: string | null;
  status: 'active' | 'hidden' | 'deleted';
  created_at: string;
  edited_at: string | null;
  author_id: string | null;
  author: PersonRef | null;
}

export interface StringDetail {
  key: string;
  state: { selected_variant_id: string | null; mode: SelectionMode; version: number; count: number } | null;
  variants: VariantDto[];
  comments: CommentDto[];
}

export interface MemberDto {
  user_id: string;
  role: Role;
  state: 'invited' | 'active';
  handle: string;
  display_name: string;
  avatar_url: string | null;
  xp: number;
  variants: number;
}

export interface GlossaryTerm {
  id: string;
  language_id: string;
  source_term: string;
  target_term: string;
  note: string | null;
  case_sensitive: boolean;
}

export interface Progress {
  total: number;
  with_variants: number;
  selected: number;
  locked: number;
  variants: number;
  contributors: number;
  by_scene: { name: string; total: number; with_variants: number; selected: number }[];
  by_chapter: { name: string; total: number; with_variants: number; selected: number }[];
  top_contributors: { handle: string; display_name: string; avatar_url: string | null; variants: number; wins: number }[];
}

export interface ActivityDto {
  id: number;
  type: string;
  payload: Record<string, unknown>;
  created_at: string;
  actor: Pick<PersonRef, 'handle' | 'display_name' | 'avatar_url'> | null;
}

export interface NotificationDto {
  id: number;
  type: string;
  payload: Record<string, unknown>;
  read: boolean;
  created_at: string;
  language: { id: string; code: string; name: string; game: string } | null;
}

export interface LeaderboardRow {
  handle: string;
  display_name: string;
  avatar_url: string | null;
  xp: number;
}

export interface ReportDto {
  id: string;
  target_type: 'variant' | 'comment';
  target_id: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  created_at: string;
  resolution: string | null;
  reporter: { handle: string; display_name: string } | null;
  string_key: string | null;
  content: string | null;
  content_status: string | null;
  content_author: { handle: string; display_name: string } | null;
}

export interface PublishJob {
  id: string;
  language_id: string;
  requested_by: string | null;
  approved_by: string | null;
  status: 'awaiting_approval' | 'queued' | 'running' | 'pr_open' | 'merged' | 'closed' | 'failed';
  bundle_hash: string | null;
  stats: { count?: number; total?: number; note?: string | null };
  branch: string | null;
  pr_number: number | null;
  pr_url: string | null;
  commit_sha: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface DiscordIntegration {
  id: string;
  scope: 'global' | 'game' | 'language' | 'moderation';
  game_id: string | null;
  language_id: string | null;
  label: string | null;
  events: string[];
  enabled: boolean;
  last_error: string | null;
  created_at: string;
}

export interface PublicProfile {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  bio: string;
  xp: number;
  level: number;
  created_at: string;
  deleted: boolean;
  role: string;
  variants: number;
  wins: number;
  votes: number;
  languages: { id: string; code: string; name: string; game: string; role: Role; variants: number }[];
  recent: { language_id: string; language: string; code: string; game: string; key: string; text: string; created_at: string; selected: boolean }[];
}

export interface TranslationMemoryHit {
  key: string;
  score: number;
  source: string;
  text: string;
}

export interface AdminOverview {
  users: number;
  banned: number;
  languages: number;
  variants: number;
  open_reports: number;
  pending_publish: number;
  failed_publish: number;
  outbox_pending: number;
  outbox_dead: number;
}

export interface GameRow {
  id: string;
  slug: string;
  name: string;
  repo: string;
  catalog_version: string;
}
