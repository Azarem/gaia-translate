/**
 * Game fonts for the text previews. Each game keeps its sheets, built fonts and CSS in its own folder
 * (`robotrek/`), and registers here which font draws which region's text of which string type.
 */
import type { StringType } from '@gaia-translate/shared';
import './robotrek/robotrek.css';

/** Which ROM's glyphs a language is drawn with. */
export type FontRegion = 'na' | 'jp';

export interface GameFont {
  /** Sets the font family. */
  className: string;
  /** Box cells (8 px) one character covers: 2 for full-width Japanese dialogue glyphs. */
  cellsPerChar: number;
  type: StringType;
  /** Console windows: class that sets `--gt-console-fg` and `--gt-console-bg`. */
  consoleClass?: string;
}

const FONTS: Record<string, Record<`${FontRegion}-${StringType}`, GameFont>> = {
  robotrek: {
    'na-string': { className: 'gt-font-robotrek-na-dialog', cellsPerChar: 1, type: 'string' },
    'na-console': { className: 'gt-font-robotrek-na-console', cellsPerChar: 1, type: 'console', consoleClass: 'gt-console-robotrek' },
    'jp-string': { className: 'gt-font-robotrek-jp-dialog', cellsPerChar: 2, type: 'string' },
    'jp-console': { className: 'gt-font-robotrek-jp-console', cellsPerChar: 1, type: 'console', consoleClass: 'gt-console-robotrek' },
  },
};

/**
 * A set's `locale` (not its code, which is a free-form slug) picks the glyphs: Japanese (`ja`, `ja-...`) is drawn
 * with the Japanese ROM's, every other language with the North American ones.
 */
export function regionOf(locale: string | null | undefined): FontRegion {
  return locale && /^ja(-|$)/i.test(locale) ? 'jp' : 'na';
}

/** The font for a game's text, or a plain monospace stand-in for a game without fonts. */
export function gameFont(game: string, locale: string | null | undefined, type: StringType | undefined): GameFont {
  const t = type ?? 'string';
  return FONTS[game]?.[`${regionOf(locale)}-${t}`] ?? { className: 'font-mono', cellsPerChar: 1, type: t };
}
