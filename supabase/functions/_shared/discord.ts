/** Discord helpers shared by the dispatcher and the interactions endpoint (no Deno APIs). */

/** Neutralises Discord markdown, links and mentions in user supplied text. */
export function escapeDiscord(text: string): string {
  return text.replace(/[\\*_~`|>#[\]()]/g, '\\$&').replace(/@/g, '@\u200b');
}

export const EMBED_COLORS = { brand: 0x4f6df5, good: 0x2eb67d, warn: 0xe8a33d, bad: 0xe5484d, muted: 0x7b8294 };
