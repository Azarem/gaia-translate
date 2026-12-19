import { describe, expect, it } from 'vitest';
import { createTestDb } from './harness.ts';

describe('migrations', () => {
  it('apply cleanly and bootstrap profiles from auth.users', async () => {
    const t = await createTestDb();
    const id = await t.addUser('Alice');
    const rows = await t.q<{ handle: string }>('select handle from public.profiles where id = $1', [id]);
    expect(rows[0]!.handle).toBe(t.handle(id));
    const settings = await t.q('select * from public.profile_settings where user_id = $1', [id]);
    expect(settings).toHaveLength(1);
  });
});
