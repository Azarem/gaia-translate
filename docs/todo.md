# To do

Planned work that is not scheduled yet.

## Expand templates in the text previews

Strings insert speaker names and window layouts with `[TPL:n]`, which reads entry n of the language set's template list
(`languages.templates`, falling back to the original North American list; see migration
`20261220000017_language_templates.sql`). The preview boxes (`apps/web/src/ui/GameText.tsx`) still draw `[TPL:n]` as a
code. They should:

- expand `[TPL:n]` with the entry of the set being previewed (`language.templates_effective`), so a renamed speaker or a
  new window template shows in every string that uses it;
- for the base languages, use the ROM's own list: North America from `index.templates.na`, Japan from
  `index.templates.jp` (`string_list_06F318`, which has its own entries and order);
- apply the codes inside the template (`[PAL:n]`, `[N]`, `[POS:x,y][BOX:w,h,..]`) to the box: colour, line breaks, and
  the window position and size of the box templates (1E to 29 in the base list);
- count the expanded text in the line-width and line-count checks of `validateVariant` (it now assumes a template adds
  nothing to the line).
