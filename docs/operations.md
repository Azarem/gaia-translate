# Operations

Companion to [infra-setup.md](infra-setup.md) (one-time provisioning). This covers launching, the domain cutover and
what to do when something breaks.

## Soft launch checklist

1. Staging fully provisioned and the [smoke test](infra-setup.md#7-smoke-test) passes, including a publish that opens a
   pull request in a **fork** of `RobotrekRetranslated` (point `games.repo` at the fork on staging).
2. Run the two-user e2e against staging: `E2E_SUPABASE_URL=... E2E_SUPABASE_ANON_KEY=... E2E_SUPABASE_SERVICE_KEY=... npm run e2e`
   (needs the dev seed, so use a throwaway staging project, never production).
3. Production provisioned. The `en` reference language is public; create one real language as the owner account and keep it
   `private` for the first week.
4. Invite 5 to 10 trusted contributors in the Discord server, collect feedback, fix, then set the language to `public`
   (this posts `language_public` to the Discord channels).
5. Announce in the Discord and on the robotrek.ing footer (already linked from `site/src/App.tsx`).

## Domain cutover

The site is built for `translate.gaia.studio` (`apps/web/public/CNAME`).

1. **Before DNS**: set repository variables, run the *Deploy* workflow, open the `github.io` URL and check the console for
   Supabase/Turnstile errors. In Supabase Auth add the production *Site URL* and redirect URLs.
2. Add the `translate` CNAME record (DNS only, grey cloud, until GitHub has issued the certificate), enable
   *Enforce HTTPS* in Pages.
3. Update the OAuth apps: callbacks stay on `https://<ref>.supabase.co/auth/v1/callback`; only the app homepage URLs change.
4. Add the Cloudflare redirect rule from `text.robotrek.ing` (see infra-setup §6). Verify
   `https://text.robotrek.ing/` lands on `https://translate.gaia.studio/g/robotrek/`.
5. Rollback is a DNS change; nothing is stored outside Supabase.

## Runbooks

**A publish is stuck in `queued` or `running`.** A cron job re-kicks stale jobs every few minutes. Check the
`publish-language` function logs (usually GitHub App permissions or the app not installed on the repo). A failed job shows
its error under *Language > Publish*; fix the cause and press *Publish* again. A job is idempotent: the branch
`translate/<target>` is force-updated and the existing pull request is reused.

**The pull request was merged but the site still says "PR open".** The `github-webhook` delivery failed. In the GitHub App
settings > *Advanced* > *Recent deliveries*, redeliver the `pull_request` event.

**Discord messages are not arriving.** *Admin* shows pending and dead counts. Dead means the webhook was deleted (401/403/404): the
integration was disabled automatically and its `last_error` is shown in *Language > Discord*; paste a new webhook URL.
Pending that does not drain means `discord-dispatch` is failing; check its logs and that the Vault secrets
`project_url` and `service_role_key` exist (the cron job calls the function with them).

**Sign-in e-mails are not arriving.** Check Resend (domain still verified, quota) and *Auth > Logs*. The built-in Supabase
mailer only sends a few messages per hour and must not be used in production.

**A user posted something abusive.** Reports arrive in *Language > Reports* (and the moderation Discord channel). Maintainers can hide
a variant or comment; admins can ban a user in *Admin* (a banned account can no longer submit or vote; existing content stays until a maintainer hides it).

**A deleted-account request.** Users do it themselves under *Account*. It calls `delete-account`, which removes the auth user;
variants and comments are anonymised, not deleted, so discussions stay readable.

**Rolling back a migration.** Migrations are forward-only. Restore from the daily backup (Pro) or write a corrective migration.
Run `supabase db dump` before risky changes.

## Performance and accessibility guardrails

- `npm run build` fails when the JavaScript needed for the first paint exceeds 240 kB gzipped (CSS: 14 kB). The budget lives in
  `apps/web/scripts/postbuild.ts`.
- CI runs an axe-core scan (WCAG 2.0/2.1 A and AA) on the static pages, on a desktop and a phone-sized viewport. Colour tokens
  in `apps/web/src/index.css` were chosen to pass AA contrast in both themes; check new colours against 4.5:1.
