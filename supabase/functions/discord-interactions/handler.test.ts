import { beforeAll, describe, expect, it } from 'vitest';
import { handle, type InteractionDeps, type LanguageCard } from './handler.ts';

let publicKey = '';
let privateKey: CryptoKey;

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  privateKey = pair.privateKey;
  publicKey = toHex(await crypto.subtle.exportKey('raw', pair.publicKey));
});

async function signed(body: unknown, tamper = false) {
  const text = JSON.stringify(body);
  const timestamp = '1700000000';
  const sig = toHex(await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, new TextEncoder().encode(timestamp + text)));
  return new Request('https://x.test/discord-interactions', {
    method: 'POST',
    body: tamper ? text.replace('progress', 'xrogress') : text,
    headers: { 'X-Signature-Ed25519': sig, 'X-Signature-Timestamp': timestamp },
  });
}

const card = (over: Partial<LanguageCard> = {}): LanguageCard => ({ id: 'l1', code: 'es', name: 'Spanish', native_name: 'Español', status: 'active', total: 200, with_variants: 120, selected: 100, contributors: 7, last_published_at: null, ...over });

const deps = (languages: LanguageCard[] = [card()]): InteractionDeps => ({
  publicKey,
  siteUrl: 'https://translate.gaia.studio/',
  defaultGame: 'robotrek',
  listLanguages: async () => languages,
  leaderboard: async () => [{ handle: 'ana', display_name: 'Ana', xp: 420 }],
});

describe('discord-interactions', () => {
  it('rejects missing or invalid signatures', async () => {
    expect((await handle(new Request('https://x.test', { method: 'POST', body: '{}' }), deps())).status).toBe(401);
    expect((await handle(await signed({ type: 2, data: { name: 'progress' } }, true), deps())).status).toBe(401);
  });

  it('answers the PING handshake', async () => {
    const res = await handle(await signed({ type: 1 }), deps());
    expect(await res.json()).toEqual({ type: 1 });
  });

  it('shows progress of one language', async () => {
    const res = await handle(await signed({ type: 2, data: { name: 'progress', options: [{ name: 'language', value: 'es' }] } }), deps());
    const body = (await res.json()) as { type: number; data: { embeds: { title: string; url: string; description: string }[]; allowed_mentions: unknown } };
    expect(body.type).toBe(4);
    expect(body.data.embeds[0]).toMatchObject({ title: 'Spanish (Español)', url: 'https://translate.gaia.studio/g/robotrek/es' });
    expect(body.data.embeds[0]!.description).toContain('50%');
    expect(body.data.allowed_mentions).toEqual({ parse: [] });
  });

  it('lists languages without an argument and reports unknown ones', async () => {
    const list = (await (await handle(await signed({ type: 2, data: { name: 'progress' } }), deps())).json()) as { data: { embeds: { description: string }[] } };
    expect(list.data.embeds[0]!.description).toContain('Spanish');
    const missing = (await (await handle(await signed({ type: 2, data: { name: 'progress', options: [{ name: 'language', value: 'xx' }] } }), deps())).json()) as { data: { content: string } };
    expect(missing.data.content).toContain('No public language');
  });

  it('shows the leaderboard', async () => {
    const res = (await (await handle(await signed({ type: 2, data: { name: 'leaderboard', options: [{ name: 'period', value: 'week' }] } }), deps())).json()) as { data: { embeds: { title: string; description: string }[] } };
    expect(res.data.embeds[0]!.title).toContain('this week');
    expect(res.data.embeds[0]!.description).toContain('420 XP');
  });

  it('autocompletes language codes', async () => {
    const request = await signed({ type: 4, data: { name: 'progress', options: [{ name: 'language', value: 'sp', focused: true }] } });
    const res = (await (await handle(request, deps([card(), card({ code: 'fr', name: 'French' })]))).json()) as { type: number; data: { choices: { value: string }[] } };
    expect(res.type).toBe(8);
    expect(res.data.choices).toEqual([{ name: 'Spanish (es)', value: 'es' }]);
  });

  it('survives backend failures', async () => {
    const broken = { ...deps(), listLanguages: async () => Promise.reject(new Error('db down')) };
    const res = (await (await handle(await signed({ type: 2, data: { name: 'progress' } }), broken)).json()) as { data: { content: string } };
    expect(res.data.content).toContain('Something went wrong');
  });
});
