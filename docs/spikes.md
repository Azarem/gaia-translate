# Spike results (S1-S6)

Run on 2026-12-16 against `gaia-core` 1.0.9, `@gaialabs/robotrek-baserom` 0.1.9 and the local USA ROM.

## S1 - module precedence: later module wins (confirmed)

`gaia-core/src/rom/rebuild/processor.ts` (`applyPatches`) applies patches in module order. A
`string_XXXXXX!` override resolves through `masterLookup`; the `replace` branch overwrites
`masterLookup[label]` with the new part, so a second module can override a label that `base` already
overrode without a "Duplicate label" error.

Empirical check: `games/robotrek/scripts/spike-rebuild.ts` generates a `lang-zz` bundle that overrides
`05A5B2` (already overridden by `modules/base/chapters/chapter_01.patch.asm`) plus 60 grown strings,
rebuilds `[base]` and `[base, lang-zz]` and both succeed. The base-only SHA-1 is `abae3fdb...`, identical
to the value recorded for the production ROM builder, so the harness is faithful.

**Consequence for bundles:** a language module must be listed after `base`. File names are layered by
name ("same name replaces the earlier file"), so generated files are prefixed:
`lang_<code>_<scene>.patch.asm`.

## S2 - string growth (confirmed with a caveat)

Doubling the text of 60 dialogue strings still rebuilds. The layout engine re-flows blocks (ROM size stays
2,162,688 bytes). The rebuild prints `Cross bank call detected ...` warnings: 342 for the base build and 348
with the grown strings (6 more). They are informational in the engine, but they show that long
translations can push strings into other banks. The site therefore:

- warns when a variant is much longer than the original (byte-budget hint, advisory only), and
- the publish preview lists total character growth versus the original text.

## S3 - font, charset and box geometry (derived from data)

- Charset: `us/stringTypes.json` (`String.layers[0].map`) defines every renderable glyph. Accented
  `é ü â ä à å ç ê ë è ï î ì Ä À É ô ö ò û ù ÿ Ö Ü á í ó ú` and `β` exist. **Missing: `ñ Ñ ¿ ¡ ß Ã õ` etc.**
  Spanish therefore needs a font patch for `ñ ¿ ¡` (the validator reports the missing glyphs as errors;
  the language owner decides how to handle them, for example by transliteration or a font module).
- Box geometry (`games/robotrek/scripts/analyze.ts` over all 2,329 original strings): `[DEF]` windows
  never exceed 26 columns x 4 rows (a handful of outliers); `[DF2] [DFT] [DF4] [DF5]` windows reach 27 columns.
  The hero name placeholder is assumed to be 6 cells wide (`settings.varWidth.NAM`, adjust when known).
- Real-font canvas preview needs the game's font tiles decompressed from the ROM; v1 renders a
  fixed-width cell grid with the exact column/row limits instead (see `apps/web/src/components/GameBox.tsx`).

## S4 - string source

`gaia-robotrek-baserom/extracted/**/actor_*.asm` is tracked and holds all 2,329 strings (single-line
`string_XXXXXX \`...\``). JP/EN/notes come from `gaia-robotrek-baserom/string_tables/map_*.csv`
(418 files) which is **not tracked**. The catalog builder reads whichever sources exist and the generated
catalog (`games/robotrek/generated/`) is committed, so CI and the web build need no source checkout.
Action for the maintainer: commit `string_tables/` to the baserom repo so the catalog can be regenerated
from a clean clone.

## S5 - `language.json` inside a module folder

`RobotrekRetranslated/scripts/generate-package.ts` only packages files whose extension is registered in
`us/fileTypes.json` (`bin raw.bin map set sprite.asm ... patch.asm asm pal raw`). `json` is not registered,
so `language.json` is ignored by the generator (and `modules/manifest.json` already coexists the same way).

## S6 - English retranslation set

The `en` language set is seeded from the 135 strings in `modules/base/chapters/chapter_00|01.patch.asm` as
imported variants (reference only). It is not published in v1: `languages.publish_target` is nullable and
`en` has it unset, so the publish wizard is disabled for it. Publishing it to `modules/base` can be enabled later
by setting `publish_target = 'base'` once an owner decides how to reconcile it with the hand edited chapter files.
