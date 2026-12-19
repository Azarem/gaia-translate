import { expect, test } from '@playwright/test';
import { backendAvailable, clearVariants, ensureCollabLanguage, pickString, SEED, sessionFor, signInContext } from './support.ts';

/**
 * Two signed-in users in two browsers work on the same string: what one submits and votes shows up for the other
 * without a reload (Realtime broadcast), and both see each other's presence.
 *
 * Needs a local Supabase with the dev seed: `npm run db:start`, then
 * `E2E_SUPABASE_URL=... E2E_SUPABASE_ANON_KEY=... E2E_SUPABASE_SERVICE_KEY=... npm run e2e` (values from `supabase status -o env`).
 */
test.describe('two-user collaboration', () => {
  test.skip(!backendAvailable, 'E2E_SUPABASE_URL / E2E_SUPABASE_ANON_KEY / E2E_SUPABASE_SERVICE_KEY are not set');
  test.skip(({ isMobile }) => isMobile, 'the realtime flow is covered on the desktop layout; mobile only reorganises the panels');
  test.beforeAll(async () => {
    if (backendAvailable) await ensureCollabLanguage();
  });

  test('a new variant and a vote appear live for the other user', async ({ browser }) => {
    const { key, text } = await pickString();
    await clearVariants(SEED.alice.id, key);
    await clearVariants(SEED.bob.id, key);

    const aliceCtx = await browser.newContext();
    const bobCtx = await browser.newContext();
    await signInContext(aliceCtx, await sessionFor(SEED.alice));
    await signInContext(bobCtx, await sessionFor(SEED.bob));
    const alice = await aliceCtx.newPage();
    const bob = await bobCtx.newPage();
    const url = `/g/${SEED.game}/${SEED.code}/s/${key}`;

    await alice.goto(url);
    await bob.goto(url);
    await expect(alice.getByRole('textbox', { name: 'Your translation' })).toBeVisible();
    await expect(bob.getByRole('textbox', { name: 'Your translation' })).toBeVisible();

    // Presence: each sees one other person.
    await expect.soft(alice.getByLabel(/1 other person online/)).toBeVisible({ timeout: 15_000 });

    // Bob submits; Alice sees it without reloading.
    await bob.getByRole('textbox', { name: 'Your translation' }).fill(text);
    await bob.getByRole('button', { name: 'Submit variant' }).click();
    await expect(alice.getByText('Zzyzx').first()).toBeVisible({ timeout: 15_000 });

    // Alice votes for it; Bob's score updates.
    await alice.getByRole('button', { name: 'Upvote' }).first().click();
    await expect(bob.getByRole('group', { name: 'Vote' }).first()).toContainText('1', { timeout: 15_000 });

    await aliceCtx.close();
    await bobCtx.close();
    await clearVariants(SEED.bob.id, key);
  });

  test('one variant per string and language: a second submit edits the first', async ({ browser }) => {
    const { key, text } = await pickString();
    await clearVariants(SEED.bob.id, key);
    const ctx = await browser.newContext();
    await signInContext(ctx, await sessionFor(SEED.bob));
    const page = await ctx.newPage();
    await page.goto(`/g/${SEED.game}/${SEED.code}/s/${key}`);

    const editor = page.getByRole('textbox', { name: 'Your translation' });
    await editor.fill(text);
    await page.getByRole('button', { name: 'Submit variant' }).click();
    // The submitted variant is now shown as "Your variant"; editing it offers Save, never a second Submit.
    await page.getByRole('button', { name: 'Edit' }).click({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Submit variant' })).toHaveCount(0);

    await ctx.close();
    await clearVariants(SEED.bob.id, key);
  });
});
