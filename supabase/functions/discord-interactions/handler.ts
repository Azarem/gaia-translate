import { EMBED_COLORS, escapeDiscord } from '../_shared/discord.ts';
import { json } from '../_shared/http.ts';

/** Public language card as returned by `list_languages`. */
export interface LanguageCard {
  id: string;
  code: string;
  name: string;
  native_name?: string | null;
  status: string;
  total: number;
  with_variants: number;
  selected: number;
  contributors: number;
  last_published_at?: string | null;
}

export interface LeaderRow {
  handle: string;
  display_name: string;
  xp: number;
}

export interface InteractionDeps {
  publicKey: string;
  siteUrl: string;
  defaultGame: string;
  listLanguages: (game: string) => Promise<LanguageCard[]>;
  leaderboard: (languageId: string | null, period: 'all' | 'week') => Promise<LeaderRow[]>;
}

const hex = (s: string) => Uint8Array.from(s.match(/../g)?.map((h) => parseInt(h, 16)) ?? []);

/** Verifies the Ed25519 signature Discord puts on every interaction (`X-Signature-Ed25519` over timestamp + body). */
export async function verifySignature(publicKey: string, signature: string, timestamp: string, body: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/i.test(publicKey) || !/^[0-9a-f]{128}$/i.test(signature) || !timestamp) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hex(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, hex(signature), new TextEncoder().encode(timestamp + body));
  } catch {
    return false;
  }
}

interface Interaction {
  type: number;
  data?: { name?: string; options?: { name: string; value?: string | number; focused?: boolean }[] };
}

const message = (content: string | null, embeds: unknown[] = []) =>
  json({ type: 4, data: { content: content ?? undefined, embeds, allowed_mentions: { parse: [] } } });

const bar = (pct: number) => {
  const filled = Math.max(0, Math.min(10, Math.round(pct / 10)));
  return `${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)}`;
};
const pctOf = (l: LanguageCard) => (l.total === 0 ? 0 : Math.floor((100 * l.selected) / l.total));

function option(i: Interaction, name: string): string | undefined {
  const v = i.data?.options?.find((o) => o.name === name)?.value;
  return v === undefined ? undefined : String(v);
}

function progress(i: Interaction, languages: LanguageCard[], game: string, site: string) {
  const code = option(i, 'language')?.toLowerCase();
  if (!code) {
    if (languages.length === 0) return message('No public languages yet. Start one at ' + site);
    const lines = languages.slice(0, 15).map((l) => `${bar(pctOf(l))} **${pctOf(l)}%** [${escapeDiscord(l.name)}](${site}/g/${game}/${l.code}) · ${l.contributors} contributors`);
    return message(null, [{ title: `Languages for ${game}`, description: lines.join('\n'), url: `${site}/g/${game}`, color: EMBED_COLORS.brand }]);
  }
  const lang = languages.find((l) => l.code === code);
  if (!lang) return message(`No public language "${escapeDiscord(code)}" for ${game}.`);
  return message(null, [
    {
      title: `${lang.name}${lang.native_name && lang.native_name !== lang.name ? ` (${lang.native_name})` : ''}`,
      url: `${site}/g/${game}/${lang.code}`,
      description: `${bar(pctOf(lang))} **${pctOf(lang)}%**`,
      color: EMBED_COLORS.good,
      fields: [
        { name: 'Chosen', value: `${lang.selected} / ${lang.total}`, inline: true },
        { name: 'With suggestions', value: String(lang.with_variants), inline: true },
        { name: 'Contributors', value: String(lang.contributors), inline: true },
      ],
      footer: { text: lang.status === 'frozen' ? 'Frozen' : lang.last_published_at ? `Last published ${lang.last_published_at.slice(0, 10)}` : 'Not published yet' },
    },
  ]);
}

async function top(i: Interaction, languages: LanguageCard[], game: string, site: string, deps: InteractionDeps) {
  const code = option(i, 'language')?.toLowerCase();
  const lang = code ? languages.find((l) => l.code === code) : undefined;
  if (code && !lang) return message(`No public language "${escapeDiscord(code)}" for ${game}.`);
  const period = option(i, 'period') === 'week' ? 'week' : 'all';
  const rows = (await deps.leaderboard(lang?.id ?? null, period)).slice(0, 10);
  if (rows.length === 0) return message('Nobody on the board yet. Be the first!');
  const medals = ['🥇', '🥈', '🥉'];
  const lines = rows.map((r, n) => `${medals[n] ?? `${n + 1}.`} [${escapeDiscord(r.display_name || r.handle)}](${site}/u/${encodeURIComponent(r.handle)}) · ${r.xp} XP`);
  return message(null, [{ title: `Top contributors${lang ? `: ${lang.name}` : ''}${period === 'week' ? ' (this week)' : ''}`, description: lines.join('\n'), url: `${site}/leaderboard`, color: EMBED_COLORS.brand }]);
}

/** Discord interactions endpoint: PING handshake, slash commands and language autocomplete. */
export async function handle(req: Request, deps: InteractionDeps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const body = await req.text();
  const ok = await verifySignature(deps.publicKey, req.headers.get('X-Signature-Ed25519') ?? '', req.headers.get('X-Signature-Timestamp') ?? '', body);
  if (!ok) return new Response('invalid request signature', { status: 401 });

  let interaction: Interaction;
  try {
    interaction = JSON.parse(body) as Interaction;
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const site = deps.siteUrl.replace(/\/+$/, '');

  if (interaction.type === 1) return json({ type: 1 });

  const game = option(interaction, 'game') ?? deps.defaultGame;
  try {
    if (interaction.type === 4) {
      const focused = interaction.data?.options?.find((o) => o.focused);
      const query = String(focused?.value ?? '').toLowerCase();
      const languages = await deps.listLanguages(game);
      const choices = languages
        .filter((l) => l.code.includes(query) || l.name.toLowerCase().includes(query))
        .slice(0, 25)
        .map((l) => ({ name: `${l.name} (${l.code})`.slice(0, 100), value: l.code }));
      return json({ type: 8, data: { choices } });
    }
    if (interaction.type !== 2) return message('Unsupported interaction.');

    switch (interaction.data?.name) {
      case 'progress':
        return progress(interaction, await deps.listLanguages(game), game, site);
      case 'leaderboard':
        return await top(interaction, await deps.listLanguages(game), game, site, deps);
      case 'translate':
        return message(null, [{ title: 'Help translate the game', description: `Browse strings, suggest wording and vote at ${site}/g/${game}`, url: `${site}/g/${game}`, color: EMBED_COLORS.brand }]);
      default:
        return message('Unknown command.');
    }
  } catch (e) {
    console.error('interaction failed', e);
    return message('Something went wrong. Please try again in a moment.');
  }
}
