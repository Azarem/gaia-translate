import { describe, expect, it, vi } from 'vitest';
import { handle, type DeleteAccountDeps } from './handler.ts';

const post = (body: unknown) => new Request('https://x.test/delete-account', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const deps = (over: Partial<DeleteAccountDeps> = {}): DeleteAccountDeps => ({
  getUser: async () => ({ id: 'u1' }),
  anonymize: vi.fn(async () => null),
  deleteAuthUser: vi.fn(async () => null),
  ...over,
});

describe('delete-account', () => {
  it('rejects anonymous callers', async () => {
    const res = await handle(post({ confirm: 'DELETE' }), deps({ getUser: async () => null }));
    expect(res.status).toBe(401);
  });
  it('requires explicit confirmation', async () => {
    const d = deps();
    expect((await handle(post({}), d)).status).toBe(400);
    expect(d.anonymize).not.toHaveBeenCalled();
  });
  it('anonymises before removing the login', async () => {
    const order: string[] = [];
    const d = deps({
      anonymize: async () => (order.push('anonymize'), null),
      deleteAuthUser: async () => (order.push('delete'), null),
    });
    const res = await handle(post({ confirm: 'DELETE' }), d);
    expect(res.status).toBe(200);
    expect(order).toEqual(['anonymize', 'delete']);
  });
  it('does not delete the login when anonymisation fails', async () => {
    const d = deps({ anonymize: async () => 'boom' });
    const res = await handle(post({ confirm: 'DELETE' }), d);
    expect(res.status).toBe(500);
    expect(d.deleteAuthUser).not.toHaveBeenCalled();
  });
  it('answers CORS preflight', async () => {
    const res = await handle(new Request('https://x.test', { method: 'OPTIONS' }), deps());
    expect(res.status).toBe(200);
  });
});
