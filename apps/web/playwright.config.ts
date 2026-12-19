import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests.
 *
 *  - `static.spec.ts` needs no backend (static pages, 404, accessibility scan) and always runs.
 *  - `collab.spec.ts` needs a local Supabase (`npm run db:start`, seeded) and is skipped unless E2E_SUPABASE_URL,
 *    E2E_SUPABASE_ANON_KEY and E2E_SUPABASE_SERVICE_KEY are set. `supabase status -o env` prints the values.
 *
 * Every spec runs twice: desktop Chrome and a phone-sized viewport (Pixel 7).
 */
const url = process.env.E2E_SUPABASE_URL ?? '';
const anonKey = process.env.E2E_SUPABASE_ANON_KEY ?? '';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'node ../../scripts/copy-catalog.ts && npx vite --port 4173 --strictPort --bypass-lock',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anonKey },
  },
});
