# Gaia Translate

Community translation management for Gaia-engine game retranslations (Robotrek today, Illusion of Gaia and others
later). Live at **https://translate.gaia.studio**.

People browse every string of a game, suggest wording (one variant per string and language), vote, discuss and curate
a **language set**. A language set is published as a pull request to the game's retranslation repository
(`modules/lang-<code>/`), where the existing ROM generator sites pick it up.

- Sign in with an e-mail code (no passwords) or Google / GitHub / Discord.
- Realtime collaboration: new variants, votes and comments appear live, with presence on each string.
- Control codes (windows, pauses, names) are validated against the original, in the browser and again in the database.
- Per-language Discord channels, plus a slash-command bot.
- Mobile and desktop layouts, keyboard accessible, light and dark themes.

## Repository layout

| Path | What |
|---|---|
| `apps/web` | Vite + React 19 single page app (GitHub Pages) |
| `packages/shared` | Pure TypeScript shared by the web app, scripts and Edge Functions: control-code codec, validation, scoring, bundle emitter, manifest helpers, game settings |
| `games/<game>` | Catalog builder per game and the generated catalog (`generated/`, committed) |
| `supabase/migrations` | Schema, RLS, RPCs, triggers, outbox, cron (the whole backend) |
| `supabase/functions` | Edge Functions: `publish-language`, `github-webhook`, `discord-dispatch`, `discord-interactions`, `delete-account`, `send-digest` |
| `supabase/tests` | SQL tests, run on PGlite (no Docker) |
| `docs` | [infra-setup.md](docs/infra-setup.md) (one-time provisioning), [operations.md](docs/operations.md) (launch, cutover, runbooks) |

Writes go through `SECURITY DEFINER` RPCs only; clients read through RLS and column grants. The anon key is public by
design, the security boundary is the database (see `supabase/tests`).

## Develop

```bash
npm ci
npm run db:start                 # local Supabase (Docker); seeds the catalog and the sign-in users
npm run dev                      # fills .env from `supabase status` on first run; http://localhost:5173
                                 # sign-in codes arrive at http://127.0.0.1:54324 (use npm run env:local to refresh .env)
```

Seed users (`supabase/seed/dev_seed.sql`): `alice@example.test`, `bob@example.test`, and `carol@example.test` (admin).

## Test

```bash
npm test               # shared logic, SQL (PGlite), Edge Function handlers, web components
npm run type-check
npm run build          # also enforces the first-load performance budget
npm run e2e            # Playwright: static pages + axe accessibility scan (desktop and phone viewport)
```

The two-user realtime e2e (`apps/web/e2e/collab.spec.ts`) needs a running local Supabase and is skipped unless
`E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY` and `E2E_SUPABASE_SERVICE_KEY` are set (`supabase status -o env`).

Edge Functions are plain Deno functions whose logic lives in testable `handler.ts` files with injected dependencies;
`index.ts` is the thin Deno wiring. `npm run sync:functions` copies `packages/shared` next to them (gitignored)
before `supabase functions serve` / `deploy`.

## Adding a game

1. `games/<game>/`: a catalog builder that outputs `generated/index.json` + `strings.<hash>.json`, and a seed SQL like
   `supabase/seed/robotrek_catalog.sql`.
2. `packages/shared/src/games/<game>.ts`: control codes, charset and box geometry (`GameSettings`).
3. A `games` row (`slug`, `repo`, `modules_path`) so publishing knows where to open the pull request.

## Licence

MIT
