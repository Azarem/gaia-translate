import { ApiError } from './errors.ts';
import { supabase } from './supabase.ts';
import type {
  ActivityDto,
  AdminOverview,
  DiscordIntegration,
  GameRow,
  GlossaryTerm,
  Language,
  BoardCard,
  LanguageCard,
  LeaderboardRow,
  MemberDto,
  MyProfile,
  NotificationDto,
  OverviewRow,
  Progress,
  PublicProfile,
  PublishJob,
  ReportDto,
  Role,
  StringDetail,
  TranslationMemoryHit,
  VariantDto,
} from './types.ts';

/** Calls a database RPC and turns PostgREST errors into ApiError (message = machine id). */
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new ApiError(error.message, undefined);
  return data as T;
}

async function select<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new ApiError(error.message);
  return data as T;
}

export const api = {
  // Profiles
  myProfile: () => rpc<MyProfile | null>('my_profile'),
  syncIdentities: () => rpc<void>('sync_identities'),
  completeOnboarding: (handle: string, displayName: string, credit: boolean) =>
    rpc<MyProfile>('complete_onboarding', { p_handle: handle, p_display_name: displayName, p_credit: credit }),
  updateSettings: (patch: { locale?: string; notify_prefs?: MyProfile['settings']['notify_prefs']; credit?: boolean }) =>
    rpc<MyProfile>('update_my_settings', { p_locale: patch.locale ?? null, p_notify_prefs: patch.notify_prefs ?? null, p_credit: patch.credit ?? null }),
  updateProfile: async (id: string, patch: { display_name?: string; bio?: string; avatar_url?: string | null; handle?: string }) => {
    const { error } = await supabase.from('profiles').update(patch).eq('id', id);
    if (!error) return;
    if (error.message.includes('profiles_handle_key')) throw new ApiError('handle_taken');
    if (error.message.includes('profiles_handle_format')) throw new ApiError('handle_invalid');
    if (error.message.includes('profiles_display_name_length')) throw new ApiError('display_name_invalid');
    throw new ApiError(error.message);
  },
  exportMyData: async (userId: string) => {
    const [variants, comments, votes, profile] = await Promise.all([
      select<unknown[]>(supabase.from('variants').select('id, language_id, string_key, text, note, status, up, down, created_at, edited_at').eq('author_id', userId)),
      select<unknown[]>(supabase.from('comments').select('id, language_id, string_key, body, status, created_at').eq('author_id', userId)),
      select<unknown[]>(supabase.from('votes').select('variant_id, value, created_at').eq('user_id', userId)),
      rpc<MyProfile | null>('my_profile'),
    ]);
    return { exported_at: new Date().toISOString(), profile, variants, comments, votes };
  },
  publicProfile: (handle: string) => rpc<PublicProfile | null>('public_profile', { p_handle: handle }),

  // Games and languages
  games: () => select<GameRow[]>(supabase.from('games').select('id, slug, name, repo, catalog_version').order('name')),
  languages: (game: string) => rpc<LanguageCard[]>('list_languages', { p_game: game }),
  language: (game: string, code: string) => rpc<Language | null>('language_by_code', { p_game: game, p_code: code }),
  stringBoard: (game: string, key: string) => rpc<BoardCard[]>('string_board', { p_game: game, p_key: key }),
  languagePreviews: (game: string, code: string) => rpc<Record<string, string>>('language_previews', { p_game: game, p_code: code }),
  createLanguage: (a: { game: string; code: string; locale: string; name: string; nativeName?: string; description?: string; fallback?: string | null }) =>
    rpc<string>('create_language', {
      p_game: a.game,
      p_code: a.code,
      p_locale: a.locale,
      p_name: a.name,
      p_native_name: a.nativeName ?? null,
      p_description: a.description ?? '',
      p_fallback: a.fallback ?? null,
    }),
  languageCodeAvailable: (game: string, code: string) => rpc<boolean>('language_code_available', { p_game: game, p_code: code }),
  updateLanguage: (id: string, patch: Record<string, unknown>, version?: number) =>
    rpc<Language>('update_language', { p_language: id, p_patch: patch, p_version: version ?? null }),
  updateTemplates: (id: string, templates: string[] | null, version?: number) =>
    rpc<Language>('update_language_templates', { p_language: id, p_templates: templates, p_version: version ?? null }),
  progress: (id: string) => rpc<Progress>('language_progress', { p_language: id }),
  activity: (id: string, limit = 30) => rpc<ActivityDto[]>('recent_activity', { p_language: id, p_limit: limit }),
  leaderboard: (language: string | null, period: 'all' | 'week') => rpc<LeaderboardRow[]>('get_leaderboard', { p_language: language, p_period: period, p_limit: 25 }),

  // Membership
  members: (id: string) => rpc<MemberDto[]>('list_members', { p_language: id }),
  invite: (id: string, handle: string, role: Exclude<Role, 'owner'>) => rpc<void>('invite_member', { p_language: id, p_handle: handle, p_role: role }),
  respondInvite: (id: string, accept: boolean) => rpc<void>('respond_invite', { p_language: id, p_accept: accept }),
  setMemberRole: (id: string, user: string, role: Exclude<Role, 'owner'>) => rpc<void>('set_member_role', { p_language: id, p_user: user, p_role: role }),
  removeMember: (id: string, user: string) => rpc<void>('remove_member', { p_language: id, p_user: user }),
  transferOwnership: (id: string, handle: string) => rpc<void>('transfer_ownership', { p_language: id, p_handle: handle }),
  myInvites: async (userId: string) =>
    select<{ language_id: string; role: Role; languages: { name: string; code: string; games: { slug: string } } }[]>(
      supabase.from('language_members').select('language_id, role, languages(name, code, games(slug))').eq('user_id', userId).eq('state', 'invited') as never,
    ),

  // Strings
  overview: (id: string) => rpc<OverviewRow[]>('language_overview', { p_language: id }),
  detail: (id: string, key: string) => rpc<StringDetail>('string_detail', { p_language: id, p_key: key }),
  submit: (id: string, key: string, text: string, note: string | null) =>
    rpc<{ id: string; created: boolean; votes_reset: boolean }>('submit_variant', { p_language: id, p_key: key, p_text: text, p_note: note }),
  deleteVariant: (variant: string) => rpc<void>('delete_variant', { p_variant: variant }),
  hideVariant: (variant: string, hidden: boolean, reason?: string) => rpc<void>('set_variant_hidden', { p_variant: variant, p_hidden: hidden, p_reason: reason ?? null }),
  vote: (variant: string, value: -1 | 0 | 1) => rpc<{ up: number; down: number; wilson: number; my_vote: number | null }>('cast_vote', { p_variant: variant, p_value: value }),
  select: (id: string, key: string, variant: string | null, mode: 'manual' | 'locked', version?: number) =>
    rpc<{ selected_variant_id: string | null; mode: string; version: number }>('select_variant', { p_language: id, p_key: key, p_variant: variant, p_mode: mode, p_version: version ?? null }),
  history: (variant: string) => rpc<{ revision: number; text: string; note: string | null; created_at: string }[]>('variant_history', { p_variant: variant }),
  memory: (id: string, key: string) => rpc<TranslationMemoryHit[]>('translation_memory', { p_language: id, p_key: key, p_limit: 5 }),

  // Comments, glossary, reports
  addComment: (id: string, key: string, body: string, variant: string | null, parent: string | null) =>
    rpc<{ id: string }>('add_comment', { p_language: id, p_key: key, p_body: body, p_variant: variant, p_parent: parent }),
  editComment: (comment: string, body: string) => rpc<void>('edit_comment', { p_comment: comment, p_body: body }),
  deleteComment: (comment: string) => rpc<void>('delete_comment', { p_comment: comment }),
  glossary: (id: string) => select<GlossaryTerm[]>(supabase.from('glossary_terms').select('*').eq('language_id', id).order('source_term')),
  upsertTerm: (id: string, source: string, target: string, note: string | null, cs: boolean) =>
    rpc<string>('upsert_glossary_term', { p_language: id, p_source: source, p_target: target, p_note: note, p_case: cs }),
  deleteTerm: (term: string) => rpc<void>('delete_glossary_term', { p_term: term }),
  report: (type: 'variant' | 'comment', target: string, reason: string) => rpc<string>('report_content', { p_type: type, p_target: target, p_reason: reason }),
  reports: (id: string, status: 'open' | 'all') => rpc<ReportDto[]>('list_reports', { p_language: id, p_status: status }),
  resolveReport: (report: string, action: 'dismiss' | 'hide' | 'resolve', note?: string) => rpc<void>('resolve_report', { p_report: report, p_action: action, p_note: note ?? null }),

  // Notifications
  notifications: (before?: number) => rpc<NotificationDto[]>('list_notifications', { p_limit: 50, p_before: before ?? null }),
  markRead: (ids?: number[]) => rpc<number>('mark_notifications_read', { p_ids: ids ?? null }),

  // Import / export / publish
  exportLanguage: (id: string) => rpc<{ code: string; name: string; strings: { key: string; text: string; variant_id: string; credit: string | null }[] }>('export_language', { p_language: id }),
  importVariants: (id: string, items: { key: string; text: string }[], credit?: string) =>
    rpc<{ imported: number; errors: { key: string; rule: string }[] }>('import_variants', { p_language: id, p_items: items, p_credit: credit ?? null }),
  requestPublish: (id: string, note?: string) => rpc<string>('request_publish', { p_language: id, p_note: note ?? null }),
  approvePublish: (job: string) => rpc<void>('approve_publish', { p_job: job }),
  cancelPublish: (job: string) => rpc<void>('cancel_publish', { p_job: job }),
  publishJobs: (id: string) =>
    select<PublishJob[]>(
      supabase
        .from('publish_jobs')
        .select('id, language_id, requested_by, approved_by, status, bundle_hash, stats, branch, pr_number, pr_url, commit_sha, error, created_at, updated_at')
        .eq('language_id', id)
        .order('created_at', { ascending: false })
        .limit(20),
    ),

  // Discord
  integrations: (id: string) =>
    select<DiscordIntegration[]>(supabase.from('discord_integrations').select('id, scope, game_id, language_id, label, events, enabled, last_error, created_at').eq('language_id', id)),
  allIntegrations: () =>
    select<DiscordIntegration[]>(supabase.from('discord_integrations').select('id, scope, game_id, language_id, label, events, enabled, last_error, created_at').neq('scope', 'language')),
  setIntegration: (a: { scope: DiscordIntegration['scope']; language?: string | null; game?: string | null; webhook?: string | null; label?: string | null; events: string[]; enabled?: boolean }) =>
    rpc<string>('set_discord_integration', {
      p_scope: a.scope, p_language: a.language ?? null, p_game: a.game ?? null, p_webhook: a.webhook ?? null,
      p_label: a.label ?? null, p_events: a.events, p_enabled: a.enabled ?? true,
    }),
  deleteIntegration: (id: string) => rpc<void>('delete_discord_integration', { p_integration: id }),
  testIntegration: (id: string) => rpc<void>('test_discord_integration', { p_integration: id }),

  // Admin
  adminOverview: () => rpc<AdminOverview>('admin_overview'),
  adminUsers: (search: string) => rpc<{ id: string; handle: string; display_name: string; role: string; xp: number; banned: boolean; created_at: string }[]>('admin_list_users', { p_search: search, p_limit: 50 }),
  adminBan: (user: string, banned: boolean) => rpc<void>('admin_ban_user', { p_user: user, p_banned: banned }),
  adminSetRole: (user: string, role: 'user' | 'admin') => rpc<void>('admin_set_role', { p_user: user, p_role: role }),
};

export type VariantWithKey = VariantDto & { key: string };
