# Infrastructure setup

Everything in this repository is code and configuration. The accounts, secrets and DNS records below have to be
created by a person with access; none of it can be automated from the repo. Work through the sections in order.
Do each step for **staging** first, then repeat for **production**.

## Production status (2026-12-20)

**Done on production** (`translate.gaia.studio`):

- [x] Supabase project linked, `supabase db push` applied.
- [x] Seeds run with the real `psql`: `robotrek_catalog` (2,073 catalog strings), `robotrek_base`, `robotrek_en`.
- [x] Auth: Site URL and redirect URLs, email OTP, the three templates, Resend SMTP, Turnstile (site key fixed).
- [x] Google OAuth working; manual linking enabled.
- [x] GitHub App installed on `RobotrekRetranslated`, function secrets set (`GITHUB_APP_ID`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_PRIVATE_KEY`).
- [x] Edge Functions deployed.
- [x] `gaia-translate` repo variables and secrets, including `SUPABASE_PROJECT_REF`.
- [x] GitHub Pages on, custom domain `translate.gaia.studio`, HTTPS enforced.
- [x] DNS: `translate.gaia.studio`, Resend mail records, Actions.
- [x] Vault: `project_url` and the legacy `service_role` key (section 1, step 5).
- [x] Admin role granted (section 1, step 7).

**Still to do:**

- [ ] Apply migrations `20261220000015_console_strings.sql` and `20261220000016_language_slugs.sql`, then re-run the
      three Robotrek seeds. The slug migration renames the seeded sets (`en-us` → `north-america`, `ja` → `japan`,
      `en` → `gaialabs`) and turns on publishing for GaiaLabs Retranslation with the target `lang-gaialabs` unless an
      admin already set one.
- [ ] Apply `20261220000018_language_owners.sql` (several owners per language). Then, as an admin, open
      *Administration > Languages and owners* and add a real owner to GaiaLabs Retranslation; once one exists, remove the
      `gaia_team` placeholder from its Team tab. Reseeding never re-adds the placeholder while a real owner exists.
- [ ] End-to-end publish test (section 7, step 5). The base languages (North America, Japan) never publish.
- [ ] Staging project (`gaia-translate-staging`): not created; everything above was done on production only.
- [ ] Discord (section 3): no application, public key or webhooks yet.
- [ ] `RESEND_API_KEY` and `DIGEST_FROM` as Edge Function secrets, so `send-digest` can send e-mail digests (section 4).
- [ ] Protect `main` on `RobotrekRetranslated` (section 2, step 6).
- [ ] `text.robotrek.ing` redirect (section 6).
- [ ] GitHub and Discord OAuth providers (only Google is set up).
- [ ] Realtime "Allow public access" off (section 1, step 6): confirm it.
- [ ] Before the legacy API keys are retired in 2027, move the Vault `service_role_key` and the functions'
      service-role check to the new `sb_secret_...` keys.

## 0. Prerequisites

- Node 24, Docker (for `supabase start`), the [Supabase CLI](https://supabase.com/docs/guides/cli).
- Admin rights on the GitHub org/user that owns `gaia-translate` and `RobotrekRetranslated`.
- Control of the `gaia.studio` and `robotrek.ing` DNS zones.

> **Rotate leaked credentials first.** During the planning spikes a database password for an older Supabase project
> was pasted into a chat. Reset it in *Project Settings > Database* before doing anything else.

## 1. Supabase projects

| Project | Purpose | Plan |
|---|---|---|
| `gaia-translate-staging` | Preview deployments, e2e | Free is fine (it pauses after ~1 week of inactivity) |
| `gaia-translate` | Production | **Pro** (free projects pause, have no backups and limited Realtime/Auth e-mail) |

For each project:

1. Create the project (region close to your contributors, strong DB password in your password manager).
2. *Database > Extensions*: enable `pg_trgm` (the first migration also does it), `pg_cron`, `pg_net`, `vault`.
3. *Project Settings > API*: note the **URL**, **anon key** and **service role key**.
4. Link and push the schema from your machine:
   ```bash
   supabase link --project-ref <ref>
   supabase db push
   psql -v ON_ERROR_STOP=1 "$DB_URL" -f supabase/seed/robotrek_catalog.sql   # games + catalog_strings (idempotent)
   psql -v ON_ERROR_STOP=1 "$DB_URL" -f supabase/seed/robotrek_base.sql      # North American + Japanese base languages (idempotent)
   psql -v ON_ERROR_STOP=1 "$DB_URL" -f supabase/seed/robotrek_en.sql        # the `gaialabs` reference language (idempotent)
   ```
   To start over later (wipe the data, apply every migration, re-seed), run `npm run db:reseed -- --db-url "$DB_URL" --admin-email <you>`
   (`scripts/reset-db.ts`); read the warning at the top of the script first.
   Use the PostgreSQL client (`psql` from a PostgreSQL install, e.g. `winget install -e --id PostgreSQL.PostgreSQL.17`
   on Windows), not `npx psql`, which is an unrelated npm package. A `WarnSendingBroadcastMessage: no partition of
   relation "messages"` warning is harmless: the rows are inserted; only the live broadcast is dropped because Realtime
   has not created today's partition yet.
   Each file is one transaction: if any statement fails, nothing is inserted, so check that `select count(*) from
   public.catalog_strings` returns about 2,000 afterwards. `DB_URL` is the *Connection string* from *Project Settings > Database* (session pooler is fine).
5. Store the two values the scheduled jobs need in Vault (SQL editor). These are separate from the Edge Function
   secrets set with `supabase secrets set` (those live under *Edge Functions > Secrets*, not in Vault). Use the
   **legacy `service_role` key** (the JWT starting with `eyJ`, under *Project Settings > API Keys > Legacy API keys*):
   the functions compare it with their built-in `SUPABASE_SERVICE_ROLE_KEY`, so a new `sb_secret_...` key is refused.
   ```sql
   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
   select vault.create_secret('<service role key>', 'service_role_key');
   ```
6. Realtime: *Realtime > Settings* > turn **off** "Allow public access" so private topics are enforced
   (the migration adds the RLS policies on `realtime.messages`).
7. Make yourself an admin after your first sign-in:
   ```sql
   update public.profiles set role = 'admin' where handle = '<your handle>';
   ```

### Auth

*Authentication > Providers / URL configuration / Emails*:

- **Site URL**: `https://translate.gaia.studio` (staging: its own URL). **Redirect URLs**: add
  `https://translate.gaia.studio/auth/callback` and `http://localhost:5173/auth/callback`.
- **Email**: enable *Email* with *Confirm email* on and **disable passwords** where the dashboard offers it (newer
  dashboards have no such switch; it is safe to skip) ("Enable email signups" stays on; the app
  only ever calls `signInWithOtp`). Set *Email OTP Length* to 6 and *Expiry* to 600 s.
- **Templates**: paste `supabase/templates/magic_link.html` into both *Magic Link* and *Confirm signup*, and
  `email_change.html` into *Change Email*. They show the 6-digit `{{ .Token }}` and a one-click link.
- **SMTP**: the built-in mailer is limited to a handful of messages per hour. Create a [Resend](https://resend.com)
  account, verify `gaia.studio` (SPF/DKIM/DMARC records), create an API key and enter it under *Project Settings >
  Authentication > SMTP* (`smtp.resend.com`, port 465, user `resend`, password = API key, sender
  `Gaia Translate <login@gaia.studio>`). Keep the Resend key for the digest function too (`RESEND_API_KEY`).
- **CAPTCHA**: *Authentication > Attack Protection* > enable Cloudflare **Turnstile** and paste the secret. The site key
  goes in the repo variable `TURNSTILE_SITE_KEY`.
- **Rate limits** (*Authentication > Rate Limits*): keep OTP sends at 30/hour/IP or lower.

### OAuth providers

Create one OAuth app per provider (and per environment). The callback URL is always
`https://<ref>.supabase.co/auth/v1/callback`; paste client id/secret into *Authentication > Providers*.

| Provider | Where | Scopes |
|---|---|---|
| Google | Google Cloud Console > APIs & Services > Credentials > OAuth client (Web) | `openid email profile` |
| GitHub | GitHub > Settings > Developer settings > OAuth Apps | `read:user user:email` |
| Discord | discord.com/developers > Applications > OAuth2 | `identify email` |

Enable **Manual linking** (*Authentication > Sign In / Providers > Allow manual linking*) so users can attach more
providers from their profile. Because every provider returns a verified e-mail, accounts with the same e-mail are
merged automatically.

## 2. GitHub App (publishing)

Publishing opens a pull request against the game repository, so the site needs a GitHub App rather than a personal
token.

1. GitHub > Settings > Developer settings > GitHub Apps > **New GitHub App** (owner: the account that owns
   `RobotrekRetranslated`).
2. Permissions: **Contents: Read & write**, **Pull requests: Read & write**, **Metadata: Read-only**.
3. Webhook: URL `https://<ref>.supabase.co/functions/v1/github-webhook`, a random secret (= `GITHUB_WEBHOOK_SECRET`),
   events **Pull request**.
4. Generate a private key (PEM). Install the app on `RobotrekRetranslated` only.
5. Set the function secrets:
   ```bash
   supabase secrets set GITHUB_APP_ID=... GITHUB_WEBHOOK_SECRET=... GITHUB_APP_PRIVATE_KEY="$(cat key.pem)"
   ```
   In **PowerShell**, `"$(cat key.pem)"` keeps only the first line of the key. Join the lines with a literal `\n`
   instead (the function turns `\n` back into newlines):
   ```powershell
   supabase secrets set GITHUB_APP_PRIVATE_KEY="$((Get-Content key.pem) -join '\n')"
   ```
   If publishing fails with a key or JWT error, this secret is the first thing to check.
6. Repository settings of `RobotrekRetranslated`: protect `main` (require a pull request and the `Validate modules / languages`
   check from `.github/workflows/validate-modules.yml`), so a published bundle is always reviewed before it reaches the generator.

## 3. Discord

1. **Channel webhooks** (no bot required): in the Discord server, *Channel settings > Integrations > Webhooks >
   New Webhook > Copy URL*. A language owner pastes the URL under *Language > Integrations*; admins can add global,
   per-game and moderation channels under *Admin*. The URL is stored in Vault and never shown again.
2. **Slash commands (optional)**: create an application at discord.com/developers, copy the **Public Key**
   (`DISCORD_PUBLIC_KEY`) and set *Interactions Endpoint URL* to
   `https://<ref>.supabase.co/functions/v1/discord-interactions`. Invite the app with the `applications.commands`
   scope and register commands once:
   ```bash
   node scripts/register-discord-commands.ts <application-id> <bot-token> [guild-id]
   ```
3. `supabase secrets set DISCORD_PUBLIC_KEY=... SITE_URL=https://translate.gaia.studio`

## 4. Edge Functions and secrets

```bash
npm run sync:functions
supabase secrets set SITE_URL=https://translate.gaia.studio RESEND_API_KEY=... DIGEST_FROM="Gaia Translate <notifications@gaia.studio>"
supabase functions deploy          # publish-language, github-webhook, delete-account, send-digest, discord-dispatch, discord-interactions
```

`supabase/config.toml` marks `github-webhook`, `discord-dispatch` and `discord-interactions` as `verify_jwt = false`
(they authenticate themselves: webhook signature, service-role bearer, Ed25519 signature).

## 5. GitHub repository (`gaia-translate`)

*Settings > Pages*: source **GitHub Actions**, custom domain `translate.gaia.studio`, enforce HTTPS.

Repository **variables**: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `TURNSTILE_SITE_KEY`, `SUPABASE_PROJECT_REF`.
`SUPABASE_PROJECT_REF` is the *Project ID* under *Project Settings > General* (the `<ref>` in `https://<ref>.supabase.co`
and in the dashboard URL).
Repository **secrets** (environment `production`): `SUPABASE_ACCESS_TOKEN` (personal access token), `SUPABASE_DB_PASSWORD`.

The anon key is public by design; the security boundary is RLS and the RPC grants (covered by the SQL tests).

## 6. DNS

| Record | Value | Notes |
|---|---|---|
| `translate.gaia.studio` | `CNAME azarem.github.io` | GitHub Pages (use your Pages user/org host) |
| `text.robotrek.ing` | proxied record + Cloudflare *Redirect Rule* | `https://text.robotrek.ing/*` to `https://translate.gaia.studio/g/robotrek/${1}` (301, preserve query string) |
| `gaia.studio` mail records | from Resend | SPF, DKIM, DMARC |

## 7. Smoke test

1. Open the site, request an e-mail code, sign in, complete onboarding.
2. Create a private language, submit a variant, vote with a second account.
3. As admin, open *Admin* and confirm the overview loads.
4. Create a Discord webhook integration for the language, press *Send test message*.
5. Publish (as a site admin or the language owner):
   1. Use the language from step 2 (any non-base language you own). New languages get the `lang-<code>` target
      automatically; for older ones, *Language settings > Publish > Publishing target > Turn on publishing*.
   2. Give it at least one **selected** string. With the default policy a variant is selected only at +3 net votes,
      so either pick one by hand (set *Selection* to manual and choose the variant on the string) or lower *minimum
      net votes* to 0 for the test.
   3. *Language settings > Publish > Publish selected translations > Create pull request*. Admins skip the approval
      step; with `publishPolicy: "admin"` on the game, other owners wait for an admin to press *Approve*.
   4. The history shows *Publishing…* then *Pull request open* with a link. Check the PR in `RobotrekRetranslated`
      (branch `translate/<target>`, files under `modules/<target>/`, plus the `manifest.json` update).
   5. If it shows *Failed*, the error text is on the job card; the function logs are under *Edge Functions >
      publish-language > Logs*. Close the test PR without merging, which marks the job *Closed* via the webhook.

## 8. Operations

- Backups: Pro includes daily backups; also run `supabase db dump` before risky migrations.
- Monitoring: *Reports > Edge Functions logs*, the *Admin* overview (failed publishes, dead Discord messages).
- Free-tier staging project: unpause it from the dashboard before a release.
- Cost watch: Realtime messages and Edge Function invocations are the only usage-based items; the broadcast triggers
  send curated, small payloads and the dispatcher batches Discord posts.
