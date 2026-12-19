import { EMBED_COLORS, escapeDiscord } from '../_shared/discord.ts';

/** Turns outbox events into Discord embeds. Pure functions (no Deno APIs). */

export interface OutboxItem {
  id: number;
  integration_id: string;
  scope: 'global' | 'game' | 'language' | 'moderation';
  label: string | null;
  event_type: string;
  payload: {
    type?: string;
    data?: Record<string, unknown>;
    language?: { id: string; code: string; name: string; game: string };
    actor?: { handle: string; display_name: string } | null;
  };
  attempts: number;
  created_at: string;
  webhook: string;
}

export interface Embed {
  title: string;
  description?: string;
  url?: string;
  color: number;
  timestamp?: string;
  footer?: { text: string };
}

const COLORS = EMBED_COLORS;
const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function str(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}

export function renderEvent(item: OutboxItem, siteUrl: string): Embed {
  const site = siteUrl.replace(/\/+$/, '');
  const p = item.payload ?? {};
  const data = p.data ?? {};
  const lang = p.language;
  const langName = lang ? escapeDiscord(lang.name) : 'a language';
  const langUrl = lang ? `${site}/g/${lang.game}/${lang.code}` : site;
  const who = p.actor ? `**${escapeDiscord(p.actor.display_name || p.actor.handle)}**` : 'Someone';
  const key = str(data.key);
  const stringUrl = lang && key ? `${langUrl}/s/${key}` : langUrl;
  const base = { timestamp: item.created_at, footer: { text: lang ? `${lang.game} · ${lang.code}` : 'Gaia Translate' } };

  switch (item.event_type) {
    case 'variant_created':
      return { ...base, title: `New suggestion in ${langName}`, description: `${who} suggested a translation for string \`${key}\`.`, url: stringUrl, color: COLORS.brand };
    case 'variant_selected':
      return { ...base, title: `Translation chosen in ${langName}`, description: `A variant was selected for string \`${key}\`.`, url: stringUrl, color: COLORS.good };
    case 'milestone': {
      const pct = str(data.pct);
      return { ...base, title: `${langName} is ${pct}% translated`, description: pct === '100' ? 'Every string has a chosen translation. Time to publish!' : 'Thank you to everyone who contributed.', url: langUrl, color: COLORS.good };
    }
    case 'contributor_joined':
      return { ...base, title: `New contributor in ${langName}`, description: `${who} made their first suggestion. Welcome!`, url: langUrl, color: COLORS.brand };
    case 'language_public':
      return { ...base, title: `${langName} is now open to everyone`, description: 'Anyone can now browse, suggest and vote.', url: langUrl, color: COLORS.brand };
    case 'language_frozen':
      return { ...base, title: `${langName} is frozen`, description: 'No new suggestions or votes are accepted until it is reopened.', url: langUrl, color: COLORS.warn };
    case 'publish_pr_opened':
      return { ...base, title: `Pull request opened for ${langName}`, description: `${str(data.count) ? `${str(data.count)} strings. ` : ''}Waiting for review and merge.`, url: str(data.pr_url) || langUrl, color: COLORS.brand };
    case 'publish_merged':
      return { ...base, title: `${langName} was merged into the game`, description: `${str(data.count) ? `${str(data.count)} strings are now part of the game. ` : ''}Thank you!`, url: str(data.pr_url) || langUrl, color: COLORS.good };
    case 'report_created':
      return { ...base, title: `New report in ${langName}`, description: `${who} reported a ${escapeDiscord(str(data.target_type) || 'item')}.`, url: `${langUrl}/settings/reports`, color: COLORS.bad };
    case 'digest': {
      const top = Array.isArray(data.top) ? (data.top as { display_name?: string; handle?: string; xp?: number }[]) : [];
      const lines = [
        `Coverage **${str(data.coverage)}%**`,
        `${str(data.new_variants)} new suggestions, ${str(data.new_winners)} chosen, ${str(data.contributors)} contributors`,
        ...(top.length ? [`Top: ${top.map((t) => `${escapeDiscord(t.display_name || t.handle || '?')} (${t.xp} XP)`).join(', ')}`] : []),
      ];
      return { ...base, title: `Weekly progress: ${langName}`, description: lines.join('\n'), url: langUrl, color: COLORS.muted };
    }
    case 'test':
      return { ...base, title: 'Gaia Translate is connected', description: 'This is a test message. Events you selected will appear here.', color: COLORS.good };
    default:
      return { ...base, title: trim(`${item.event_type.replace(/_/g, ' ')} · ${langName}`, 200), url: langUrl, color: COLORS.muted };
  }
}
