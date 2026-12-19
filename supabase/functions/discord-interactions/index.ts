import { adminClient, env } from '../_shared/clients.ts';
import { handle, type LanguageCard, type LeaderRow } from './handler.ts';

Deno.serve((req) =>
  handle(req, {
    publicKey: env('DISCORD_PUBLIC_KEY'),
    siteUrl: env('SITE_URL') || 'https://translate.gaia.studio',
    defaultGame: 'robotrek',
    // Called with the service role: list_languages then only returns public, non-archived languages.
    listLanguages: async (game) => {
      const { data, error } = await adminClient().rpc('list_languages', { p_game: game });
      if (error) throw new Error(error.message);
      return (data ?? []) as LanguageCard[];
    },
    leaderboard: async (languageId, period) => {
      const { data, error } = await adminClient().rpc('get_leaderboard', { p_language: languageId, p_period: period, p_limit: 10 });
      if (error) throw new Error(error.message);
      return (data ?? []) as LeaderRow[];
    },
  }),
);
