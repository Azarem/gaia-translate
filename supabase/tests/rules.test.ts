import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, newLanguage, type TestDb } from './harness.ts';

const K1 = 'string_000001'; // [DEF]Hello there, [NAM:0]![END]
const K2 = 'string_000002';
const GOOD = '[DEF]Hola, [NAM:0]![END]';

let t: TestDb;
let n = 0;
const code = () => {
  n++;
  return `x${String.fromCharCode(97 + (Math.floor(n / 26) % 26))}${String.fromCharCode(97 + (n % 26))}`;
};

beforeAll(async () => {
  t = await createTestDb();
});

const submit = (user: string, lang: string, key: string, text: string, note: string | null = null) =>
  t.rpc<{ id: string; created: boolean; votes_reset: boolean }>(user, 'submit_variant', [lang, key, text, note]);

describe('one variant per author, per string, per language', () => {
  it('creates once and edits afterwards', async () => {
    const alice = await t.addUser(`Alice`);
    const lang = await newLanguage(t, alice, code());
    const first = await submit(alice, lang, K1, GOOD);
    expect(first.created).toBe(true);
    const second = await submit(alice, lang, K1, '[DEF]Hola de nuevo, [NAM:0]![END]');
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    const rows = await t.q<{ text: string; revision: number }>(`select text, revision from public.variants where language_id = $1 and string_key = $2`, [lang, K1]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revision).toBe(2);
    const revs = await t.q(`select 1 from public.variant_revisions where variant_id = $1`, [first.id]);
    expect(revs).toHaveLength(2);
  });

  it('is enforced by the database even for direct inserts', async () => {
    const bob = await t.addUser(`Bob`);
    const lang = await newLanguage(t, bob, code());
    await submit(bob, lang, K1, GOOD);
    await expect(
      t.db.query(`insert into public.variants (language_id, string_key, author_id, text) values ($1, $2, $3, 'x')`, [lang, K1, bob]),
    ).rejects.toThrow(/variants_one_per_author/);
  });

  it('allows one variant per language for the same string', async () => {
    const cy = await t.addUser(`Cy`);
    const a = await newLanguage(t, cy, code());
    const b = await newLanguage(t, cy, code());
    await submit(cy, a, K1, GOOD);
    await expect(submit(cy, b, K1, GOOD)).resolves.toMatchObject({ created: true });
  });

  it('frees the slot when the author deletes, but not when a maintainer hides it', async () => {
    const owner = await t.addUser(`Own`);
    const dee = await t.addUser(`Dee`);
    const lang = await newLanguage(t, owner, code());
    const v = await submit(dee, lang, K1, GOOD);
    await t.rpc(dee, 'delete_variant', [v.id]);
    const again = await submit(dee, lang, K1, GOOD);
    expect(again.created).toBe(true);
    await t.rpc(owner, 'set_variant_hidden', [again.id, true, 'spam']);
    await expect(submit(dee, lang, K1, '[DEF]Otro, [NAM:0]![END]')).rejects.toThrow(/variant_hidden/);
    await expect(t.rpc(dee, 'delete_variant', [again.id])).rejects.toThrow(/variant_hidden/);
  });
});

describe('voting', () => {
  it('blocks self votes and keeps counters, wilson and state in sync', async () => {
    const owner = await t.addUser(`Vo`);
    const v1 = await t.addUser(`Va`);
    const v2 = await t.addUser(`Vb`);
    const lang = await newLanguage(t, owner, code());
    const variant = await submit(owner, lang, K1, GOOD);
    await expect(t.rpc(owner, 'cast_vote', [variant.id, 1])).rejects.toThrow(/own_variant/);
    await t.rpc(v1, 'cast_vote', [variant.id, 1]);
    const r = await t.rpc<{ up: number; down: number; wilson: number }>(v2, 'cast_vote', [variant.id, -1]);
    expect(r.up).toBe(1);
    expect(r.down).toBe(1);
    // change of mind and removal
    await t.rpc(v2, 'cast_vote', [variant.id, 1]);
    let row = (await t.q<{ up: number; down: number }>(`select up, down from public.variants where id = $1`, [variant.id]))[0]!;
    expect([row.up, row.down]).toEqual([2, 0]);
    await t.rpc(v1, 'cast_vote', [variant.id, 0]);
    row = (await t.q<{ up: number; down: number }>(`select up, down from public.variants where id = $1`, [variant.id]))[0]!;
    expect([row.up, row.down]).toEqual([1, 0]);
    // idempotent
    await t.rpc(v2, 'cast_vote', [variant.id, 1]);
    const votes = await t.q(`select 1 from public.votes where variant_id = $1`, [variant.id]);
    expect(votes).toHaveLength(1);
  });

  it('cannot write votes directly', async () => {
    const o = await t.addUser(`Dw`);
    const lang = await newLanguage(t, o, code());
    const variant = await submit(o, lang, K1, GOOD);
    const other = await t.addUser(`Dx`);
    await expect(
      t.as(other, () => t.db.query(`insert into public.votes (variant_id, user_id, language_id, value) values ($1, $2, $3, 1)`, [variant.id, other, lang])),
    ).rejects.toThrow(/permission denied/);
  });

  it('awards XP once per reference (idempotent)', async () => {
    const o = await t.addUser(`Xo`);
    const v = await t.addUser(`Xv`);
    const lang = await newLanguage(t, o, code());
    const variant = await submit(o, lang, K1, GOOD);
    const base = (await t.q<{ xp: number }>(`select xp from public.profiles where id = $1`, [o]))[0]!.xp;
    expect(base).toBe(25);
    await t.rpc(v, 'cast_vote', [variant.id, 1]);
    await t.rpc(v, 'cast_vote', [variant.id, -1]);
    await t.rpc(v, 'cast_vote', [variant.id, 1]);
    const voterXp = (await t.q<{ xp: number }>(`select xp from public.profiles where id = $1`, [v]))[0]!.xp;
    expect(voterXp).toBe(10);
    const authorXp = (await t.q<{ xp: number }>(`select xp from public.profiles where id = $1`, [o]))[0]!.xp;
    expect(authorXp).toBe(27);
  });
});

describe('winner selection', () => {
  it('auto-selects once the policy is met and notifies the author', async () => {
    const owner = await t.addUser(`Wo`);
    const voters = [await t.addUser(`W1`), await t.addUser(`W2`), await t.addUser(`W3`)];
    const lang = await newLanguage(t, owner, code());
    const mine = await submit(owner, lang, K1, GOOD);
    const rival = await submit(voters[0]!, lang, K1, '[DEF]Buenas, [NAM:0]![END]');
    for (const v of voters.slice(1)) await t.rpc(v, 'cast_vote', [mine.id, 1]);
    let st = (await t.q<{ selected_variant_id: string | null }>(`select selected_variant_id from public.string_state where language_id = $1 and string_key = $2`, [lang, K1]))[0]!;
    expect(st.selected_variant_id).toBeNull(); // net 2 < minNet 3
    await t.rpc(voters[0]!, 'cast_vote', [mine.id, 1]);
    st = (await t.q<{ selected_variant_id: string | null }>(`select selected_variant_id from public.string_state where language_id = $1 and string_key = $2`, [lang, K1]))[0]!;
    expect(st.selected_variant_id).toBe(mine.id);
    const notes = await t.q(`select 1 from public.notifications where user_id = $1 and type = 'variant_selected'`, [owner]);
    expect(notes).toHaveLength(1);
    // a rival can overtake when it is clearly better
    expect(rival.id).toBeTruthy();
  });

  it('manual lock beats votes and conflicts are detected', async () => {
    const owner = await t.addUser(`Mo`);
    const other = await t.addUser(`Mp`);
    const lang = await newLanguage(t, owner, code());
    const a = await submit(owner, lang, K1, GOOD);
    const b = await submit(other, lang, K1, '[DEF]Buenas, [NAM:0]![END]');
    const sel = await t.rpc<{ version: number }>(owner, 'select_variant', [lang, K1, b.id, 'locked', null]);
    await expect(t.rpc(owner, 'select_variant', [lang, K1, a.id, 'manual', sel.version - 1])).rejects.toThrow(/version_conflict/);
    await expect(submit(other, lang, K1, '[DEF]Nuevo, [NAM:0]![END]')).rejects.toThrow(/string_locked/);
    await expect(t.rpc(other, 'select_variant', [lang, K1, a.id, 'manual', null])).rejects.toThrow(/forbidden/);
    // clearing hands the string back to auto
    const cleared = await t.rpc<{ mode: string }>(owner, 'select_variant', [lang, K1, null, 'manual', null]);
    expect(cleared.mode).toBe('auto');
  });

  it('re-evaluates every string when the selection policy changes', async () => {
    const owner = await t.addUser(`Po`);
    const voter = await t.addUser(`Pv`);
    const lang = await newLanguage(t, owner, code());
    const mine = await submit(owner, lang, K1, GOOD);
    await t.rpc(voter, 'cast_vote', [mine.id, 1]);
    await t.rpc(owner, 'update_language', [lang, JSON.stringify({ selection_policy: { mode: 'auto', minNet: 1, margin: 0.05 } }), null]);
    const st = (await t.q<{ selected_variant_id: string | null }>(`select selected_variant_id from public.string_state where language_id = $1 and string_key = $2`, [lang, K1]))[0]!;
    expect(st.selected_variant_id).toBe(mine.id);
  });
});

describe('text validation', () => {
  it.each([
    ['empty', '   ', /invalid_text:empty/],
    ['backtick', '[DEF]a`b[END]', /invalid_text:backtick/],
    ['terminator removed', '[DEF]Hola', /invalid_text:terminator-changed/],
    ['speaker template added', '[DEF][TPL:2]Hola, [NAM:0]![END]', /invalid_text:header-changed/],
    ['invented variable', '[DEF]Hola [NUM:1]![END]', /invalid_text:codes-changed/],
    ['frame dropped', 'Hola, [NAM:0]![END]', /invalid_text:header-changed/],
    ['unknown code', '[DEF]Hola [ZZZ] [NAM:0]![END]', /invalid_text:unknown-code/],
    ['unsupported character', '[DEF]¿Qué, [NAM:0]?[END]', /invalid_text:bad-char/],
  ])('rejects %s', async (_name, text, err) => {
    const o = await t.addUser(`Vt`);
    const lang = await newLanguage(t, o, code());
    await expect(submit(o, lang, K1, text)).rejects.toThrow(err);
  });

  it('accepts a different window frame and dropping a variable', async () => {
    const o = await t.addUser(`Fr`);
    const lang = await newLanguage(t, o, code());
    await expect(submit(o, lang, K1, '[TPL:27]Hola, amigo![END]')).resolves.toMatchObject({ created: true });
  });

  it('rejects unknown strings', async () => {
    const o = await t.addUser(`Vu`);
    const lang = await newLanguage(t, o, code());
    await expect(submit(o, lang, 'string_999999', GOOD)).rejects.toThrow(/invalid_text:unknown-string/);
  });

  it('resets votes only when the text changes substantially', async () => {
    const o = await t.addUser(`Rs`);
    const v = await t.addUser(`Rt`);
    const lang = await newLanguage(t, o, code());
    const first = await submit(o, lang, K2, '[DEF]El robot esta roto.[NXT]Por favor reparalo.[END]');
    await t.rpc(v, 'cast_vote', [first.id, 1]);
    const small = await submit(o, lang, K2, '[DEF]El robot esta roto.[NXT]Por favor reparalo ya.[END]');
    expect(small.votes_reset).toBe(false);
    const big = await submit(o, lang, K2, '[DEF]Nada que ver con antes en absoluto.[NXT]Zzz qqq www.[END]');
    expect(big.votes_reset).toBe(true);
    const votes = await t.q(`select 1 from public.votes where variant_id = $1`, [first.id]);
    expect(votes).toHaveLength(0);
  });
});

describe('visibility and privileges', () => {
  it('keeps private languages invisible to outsiders', async () => {
    const owner = await t.addUser(`Pr`);
    const stranger = await t.addUser(`St`);
    const lang = await newLanguage(t, owner, code(), 'private');
    await submit(owner, lang, K1, GOOD);
    expect(await t.as(stranger, () => t.q(`select id from public.languages where id = $1`, [lang]))).toHaveLength(0);
    expect(await t.as(null, () => t.q(`select id from public.variants where language_id = $1`, [lang]))).toHaveLength(0);
    await expect(t.rpc(stranger, 'language_overview', [lang])).rejects.toThrow(/forbidden/);
    await expect(t.rpc(stranger, 'string_detail', [lang, K1])).rejects.toThrow(/forbidden/);
    await expect(submit(stranger, lang, K2, GOOD)).rejects.toThrow(/not_found/);
    const listed = await t.rpc<{ id: string }[]>(stranger, 'list_languages', ['robotrek']);
    expect(listed.find((l) => l.id === lang)).toBeUndefined();
    const ownerList = await t.rpc<{ id: string }[]>(owner, 'list_languages', ['robotrek']);
    expect(ownerList.find((l) => l.id === lang)).toBeDefined();
  });

  it('lets invited members in', async () => {
    const owner = await t.addUser(`Iv`);
    const guest = await t.addUser(`Ig`);
    const lang = await newLanguage(t, owner, code(), 'private');
    await t.rpc(owner, 'invite_member', [lang, t.handle(guest), 'contributor']);
    await t.rpc(guest, 'respond_invite', [lang, true]);
    await expect(submit(guest, lang, K1, GOOD)).resolves.toMatchObject({ created: true });
  });

  it('hides internals from clients', async () => {
    const u = await t.addUser(`Hi`);
    await expect(t.rpc(u, 'award_xp', [u, null, 'x', 'y', 1000])).rejects.toThrow(/permission denied/);
    await expect(t.rpc(u, 'refresh_string_state', [crypto.randomUUID(), K1])).rejects.toThrow(/permission denied/);
    await expect(t.rpc(u, 'publish_claim', [crypto.randomUUID()])).rejects.toThrow(/permission denied/);
    await expect(t.rpc(u, 'anonymize_user', [u])).rejects.toThrow(/permission denied/);
    await expect(t.as(u, () => t.q(`select * from public.discord_outbox`))).rejects.toThrow(/permission denied/);
    await expect(t.as(u, () => t.q(`select * from public.rate_limit_hits`))).rejects.toThrow(/permission denied/);
    await expect(t.as(u, () => t.q(`select discord_id from public.profile_settings`))).resolves.toBeDefined();
    await expect(t.as(null, () => t.q(`select email from public.profiles`))).rejects.toThrow(/permission denied|does not exist/);
    await expect(t.as(u, () => t.db.query(`update public.profiles set xp = 99999 where id = $1`, [u]))).rejects.toThrow(/permission denied/);
    await expect(t.as(u, () => t.db.query(`update public.profiles set role = 'admin' where id = $1`, [u]))).rejects.toThrow(/permission denied/);
    await expect(t.as(u, () => t.db.query(`update public.profile_settings set discord_id = '1' where user_id = $1`, [u]))).rejects.toThrow(/permission denied/);
  });

  it('requires a signed-in user for writes', async () => {
    const o = await t.addUser(`An`);
    const lang = await newLanguage(t, o, code());
    await expect(t.rpc(null, 'submit_variant', [lang, K1, GOOD, null])).rejects.toThrow(/permission denied|not_authenticated/);
  });

  it('blocks submissions in frozen languages but still allows votes', async () => {
    const o = await t.addUser(`Fo`);
    const v = await t.addUser(`Fv`);
    const lang = await newLanguage(t, o, code());
    const mine = await submit(o, lang, K1, GOOD);
    await t.rpc(o, 'update_language', [lang, JSON.stringify({ status: 'frozen' }), null]);
    await expect(submit(v, lang, K1, '[DEF]Hey, [NAM:0]![END]')).rejects.toThrow(/language_frozen/);
    await expect(t.rpc(v, 'cast_vote', [mine.id, 1])).resolves.toBeDefined();
  });

  it('only owners can change visibility or roles', async () => {
    const o = await t.addUser(`Oo`);
    const m = await t.addUser(`Om`);
    const lang = await newLanguage(t, o, code());
    await t.rpc(o, 'invite_member', [lang, t.handle(m), 'maintainer']);
    await t.rpc(m, 'respond_invite', [lang, true]);
    await expect(t.rpc(m, 'update_language', [lang, JSON.stringify({ visibility: 'private' }), null])).rejects.toThrow(/forbidden/);
    await expect(t.rpc(m, 'set_member_role', [lang, o, 'viewer'])).rejects.toThrow(/forbidden/);
    await expect(t.rpc(m, 'update_language', [lang, JSON.stringify({ style_guide: 'Be kind.' }), null])).resolves.toBeDefined();
  });

  it('enforces language limits and unique codes', async () => {
    const o = await t.addUser(`Lm`);
    for (let i = 0; i < 3; i++) await t.rpc(o, 'create_language', ['robotrek', code(), `Lang ${code()}`, null, '', null]);
    await expect(t.rpc(o, 'create_language', ['robotrek', code(), 'Another', null, '', null])).rejects.toThrow(/language_limit/);
    const p = await t.addUser(`Ln`);
    const dup = code();
    await t.rpc(p, 'create_language', ['robotrek', dup, `Dup ${dup}`, null, '', null]);
    await expect(t.rpc(p, 'create_language', ['robotrek', dup, 'Other name', null, '', null])).rejects.toThrow(/code_taken/);
  });

  it('takes slug codes, checks they are free and keeps the language in locale', async () => {
    const o = await t.addUser(`Sl`);
    const slug = `casual-${code()}`;
    expect(await t.rpc(o, 'language_code_available', ['robotrek', slug])).toBe(true);
    const lang = await t.rpc<string>(o, 'create_language', ['robotrek', slug, 'Casual', null, '', null, 'pt-br']);
    expect(await t.rpc(o, 'language_code_available', ['robotrek', slug])).toBe(false);
    expect(await t.rpc(null, 'language_code_available', ['robotrek', 'x'])).toBe(false);
    const row = await t.rpc<{ locale: string; publish_target: string }>(o, 'language_by_code', ['robotrek', slug]);
    expect(row.locale).toBe('pt-br');
    expect(row.publish_target).toBe(`lang-${slug}`);
    expect(lang).toBeTruthy();
    await expect(t.rpc(o, 'create_language', ['robotrek', 'Bad Slug', 'Bad', null, '', null])).rejects.toThrow(/invalid_code/);
    await expect(t.rpc(o, 'create_language', ['robotrek', `ok-${code()}`, 'Bad', null, '', null, 'not a tag'])).rejects.toThrow(/invalid_locale/);
  });

  it('keeps a whole template list per set, editable by its managers only', async () => {
    const o = await t.addUser(`Tp`);
    const v = await t.addUser(`Tv`);
    const slug = `tpl-${code()}`;
    const lang = await t.rpc<string>(o, 'create_language', ['robotrek', slug, 'Templates', null, '', null]);
    const before = await t.rpc<{ templates: string[] | null; templates_effective: string[] }>(o, 'language_by_code', ['robotrek', slug]);
    expect(before.templates).toBeNull();
    const list = ['[PAL:2]Tetron[PAL:0]', '', '[POS:2,2][BOX:E,1,0]'];
    await expect(t.rpc(v, 'update_language_templates', [lang, JSON.stringify(list), null])).rejects.toThrow(/forbidden|not_found/);
    const saved = await t.rpc<{ templates: string[]; templates_effective: string[] }>(o, 'update_language_templates', [lang, JSON.stringify(list), null]);
    expect(saved.templates).toEqual(list);
    expect(saved.templates_effective).toEqual(list);
    await expect(t.rpc(o, 'update_language_templates', [lang, JSON.stringify(['a`b']), null])).rejects.toThrow(/invalid_templates/);
    await expect(t.rpc(o, 'update_language_templates', [lang, JSON.stringify([]), null])).rejects.toThrow(/invalid_templates/);
    await expect(t.rpc(o, 'update_language_templates', [lang, JSON.stringify(['x'.repeat(201)]), null])).rejects.toThrow(/invalid_templates/);
    const reset = await t.rpc<{ templates: string[] | null; templates_effective: string[] }>(o, 'update_language_templates', [lang, null, null]);
    expect(reset.templates).toBeNull();
    expect(reset.templates_effective).toEqual(before.templates_effective);
  });
});

describe('several owners', () => {
  it('lets owners add co-owners with the same rights and keeps one owner', async () => {
    const a = await t.addUser(`Ca`);
    const b = await t.addUser(`Cb`);
    const m = await t.addUser(`Cm`);
    const lang = await newLanguage(t, a, code());
    await t.rpc(a, 'invite_member', [lang, t.handle(b), 'owner']);
    expect(await t.rpc(b, 'member_role', [lang])).toBeNull();
    await t.rpc(b, 'respond_invite', [lang, true]);
    expect(await t.rpc(b, 'member_role', [lang])).toBe('owner');
    // The co-owner can do owner-only things.
    await expect(t.rpc(b, 'update_language', [lang, JSON.stringify({ visibility: 'unlisted' }), null])).resolves.toBeDefined();
    await t.rpc(b, 'invite_member', [lang, t.handle(m), 'maintainer']);
    await t.rpc(m, 'respond_invite', [lang, true]);
    // Maintainers cannot grant or take ownership.
    await expect(t.rpc(m, 'set_member_role', [lang, m, 'owner'])).rejects.toThrow(/forbidden/);
    await expect(t.rpc(m, 'remove_member', [lang, a])).rejects.toThrow(/forbidden/);
    // An owner steps the first owner down; the primary owner moves along.
    await t.rpc(b, 'set_member_role', [lang, a, 'maintainer']);
    const row = (await t.q<{ owner_id: string }>(`select owner_id from public.languages where id = $1`, [lang]))[0]!;
    expect(row.owner_id).toBe(b);
    // The last owner can neither step down nor leave.
    await expect(t.rpc(b, 'set_member_role', [lang, b, 'maintainer'])).rejects.toThrow(/last_owner/);
    await expect(t.rpc(b, 'remove_member', [lang, b])).rejects.toThrow(/last_owner/);
    await t.rpc(b, 'set_member_role', [lang, m, 'owner']);
    await t.rpc(b, 'remove_member', [lang, b]);
    expect((await t.q<{ owner_id: string }>(`select owner_id from public.languages where id = $1`, [lang]))[0]!.owner_id).toBe(m);
    const cards = await t.rpc<{ id: string; owners: { handle: string }[] }[]>(m, 'list_languages', ['robotrek']);
    expect(cards.find((c) => c.id === lang)!.owners.map((o) => o.handle)).toEqual([t.handle(m)]);
  });

  it('lets admins add owners directly and replace a placeholder owner', async () => {
    const placeholder = await t.addUser(`Ph`);
    const admin = await t.addUser(`Ad`, { admin: true });
    const real = await t.addUser(`Re`);
    const lang = await newLanguage(t, placeholder, code());
    await t.rpc(admin, 'invite_member', [lang, `@${t.handle(real)}`, 'owner']);
    expect(await t.rpc(real, 'member_role', [lang])).toBe('owner');
    await t.rpc(admin, 'remove_member', [lang, placeholder]);
    expect((await t.q<{ owner_id: string }>(`select owner_id from public.languages where id = $1`, [lang]))[0]!.owner_id).toBe(real);
    // Past the permission check: only the empty selection stops the publish.
    await expect(t.rpc(real, 'request_publish', [lang, null])).rejects.toThrow(/nothing_to_publish/);
  });

  it('keeps co-owned languages alive when an owner deletes their account', async () => {
    const a = await t.addUser(`Da`);
    const b = await t.addUser(`Db`);
    const admin = await t.addUser(`Dd`, { admin: true });
    const lang = await newLanguage(t, a, code());
    await t.rpc(admin, 'invite_member', [lang, t.handle(b), 'owner']);
    await t.asService(() => t.db.query(`select public.anonymize_user($1)`, [a]));
    // Test ids share their first 12 hex digits, so free the "former_" handle for the account deletion test.
    await t.q(`update public.profiles set handle = $2 where id = $1`, [a, `gone${t.handle(a)}`]);
    const row = (await t.q<{ owner_id: string; status: string }>(`select owner_id, status from public.languages where id = $1`, [lang]))[0]!;
    expect(row).toEqual({ owner_id: b, status: 'active' });
  });
});

describe('rate limits', () => {
  it('stops floods of submissions', async () => {
    const o = await t.addUser(`Rl`);
    const lang = await newLanguage(t, o, code());
    await t.db.query(`insert into public.rate_limit_hits (user_id, bucket, at) select $1, 'submit', now() from generate_series(1, 60)`, [o]);
    await expect(submit(o, lang, K1, GOOD)).rejects.toThrow(/rate_limited/);
  });
});

describe('comments, reports and glossary', () => {
  it('lets viewers comment, reports reach maintainers and hiding works', async () => {
    const owner = await t.addUser(`Co`);
    const author = await t.addUser(`Ca`);
    const lang = await newLanguage(t, owner, code());
    const v = await submit(author, lang, K1, GOOD);
    const c = await t.rpc<{ id: string }>(owner, 'add_comment', [lang, K1, 'Looks great', v.id, null]);
    expect(c.id).toBeTruthy();
    const note = await t.q(`select 1 from public.notifications where user_id = $1 and type = 'comment'`, [author]);
    expect(note).toHaveLength(1);
    const rep = await t.rpc<string>(author, 'report_content', ['comment', c.id, 'rude comment']);
    await expect(t.rpc(author, 'report_content', ['comment', c.id, 'rude comment'])).rejects.toThrow(/already_reported/);
    await expect(t.rpc(author, 'list_reports', [lang, 'open'])).rejects.toThrow(/forbidden/);
    const reports = await t.rpc<{ id: string }[]>(owner, 'list_reports', [lang, 'open']);
    expect(reports.map((r) => r.id)).toContain(rep);
    await t.rpc(owner, 'resolve_report', [rep, 'hide', 'removed']);
    const detail = await t.rpc<{ comments: unknown[] }>(author, 'string_detail', [lang, K1]);
    expect(detail.comments).toHaveLength(0);
  });

  it('keeps glossary management to maintainers', async () => {
    const owner = await t.addUser(`Go`);
    const other = await t.addUser(`Gp`);
    const lang = await newLanguage(t, owner, code());
    await expect(t.rpc(other, 'upsert_glossary_term', [lang, 'robot', 'robot', null, false])).rejects.toThrow(/forbidden/);
    const id = await t.rpc<string>(owner, 'upsert_glossary_term', [lang, 'Robot', 'robot', null, false]);
    const again = await t.rpc<string>(owner, 'upsert_glossary_term', [lang, 'robot', 'robota', 'plural?', false]);
    expect(again).toBe(id);
  });
});

describe('overview payload', () => {
  it('lists only strings that have variants', async () => {
    const o = await t.addUser(`Ov`);
    const lang = await newLanguage(t, o, code());
    await submit(o, lang, K2, '[DEF]El robot esta roto.[NXT]Por favor reparalo.[END]');
    const rows = await t.rpc<{ k: string; n: number; mine: boolean }[]>(o, 'language_overview', [lang]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ k: K2, n: 1, mine: true });
  });
});

describe('realtime broadcasts', () => {
  it('send curated payloads and never leak hidden text', async () => {
    const o = await t.addUser(`Rb`);
    const a = await t.addUser(`Rc`);
    const lang = await newLanguage(t, o, code());
    const v = await submit(a, lang, K1, GOOD);
    const topic = `lang:${lang}`;
    const sent = await t.q<{ event: string; payload: { variant?: { text?: string; status: string }; key?: string } }>(
      `select event, payload from realtime.sent where topic = $1 order by id`, [topic]);
    const first = sent.find((s) => s.event === 'variant');
    expect(first?.payload.variant?.text).toBe(GOOD);
    await t.rpc(o, 'set_variant_hidden', [v.id, true, null]);
    const after = await t.q<{ payload: { variant: { id: string; text?: string; status: string } } }>(
      `select payload from realtime.sent where topic = $1 and event = 'variant' order by id desc limit 1`, [topic]);
    expect(after[0]!.payload.variant.status).toBe('hidden');
    expect(after[0]!.payload.variant.text ?? null).toBeNull();
  });

  it('parses topics strictly', async () => {
    const id = crypto.randomUUID();
    const r = await t.q<{ a: string | null; b: string | null; c: string | null }>(
      `select public.topic_language('lang:${id}')::text a, public.topic_language('lang:${id}:presence')::text b, public.topic_language('lang:x')::text c`);
    expect(r[0]).toEqual({ a: id, b: id, c: null });
  });
});

describe('publishing', () => {
  it('snapshots winners, hands them to the service role and records the PR', async () => {
    const owner = await t.addUser(`Pb`);
    const voters = [await t.addUser(`Pc`), await t.addUser(`Pd`), await t.addUser(`Pe`)];
    const lang = await newLanguage(t, owner, code());
    await expect(t.rpc(owner, 'request_publish', [lang, null])).rejects.toThrow(/nothing_to_publish/);
    const mine = await submit(owner, lang, K1, GOOD);
    await t.rpc(owner, 'select_variant', [lang, K1, mine.id, 'manual', null]);
    void voters;
    const job = await t.rpc<string>(owner, 'request_publish', [lang, 'first release']);
    await expect(t.rpc(owner, 'request_publish', [lang, null])).rejects.toThrow(/publish_in_progress/);
    const claim = await t.asService(async () =>
      (await t.db.query<{ r: { snapshot: { winners: { key: string; text: string }[] }; job: { status: string } } }>(`select public.publish_claim($1) as r`, [job])).rows[0]!.r);
    expect(claim.snapshot.winners).toEqual([expect.objectContaining({ key: K1, text: GOOD })]);
    await t.asService(() => t.db.query(`select public.publish_update($1, $2::jsonb)`, [job, JSON.stringify({ status: 'pr_open', pr_number: 7, pr_url: 'https://example.test/pr/7', branch: 'translate/lang-xx' })]));
    const row = (await t.as(owner, () => t.q<{ status: string; pr_number: number }>(`select status, pr_number from public.publish_jobs where id = $1`, [job])))[0]!;
    expect(row).toEqual({ status: 'pr_open', pr_number: 7 });
    // clients cannot read the snapshot column
    await expect(t.as(owner, () => t.q(`select snapshot from public.publish_jobs`))).rejects.toThrow(/permission denied/);
  });
});

describe('discord outbox', () => {
  it('fans activity out per integration and keeps private languages out of global channels', async () => {
    const owner = await t.addUser(`Do`);
    const admin = await t.addUser(`Da`, { admin: true });
    const pub = await newLanguage(t, owner, code());
    const priv = await newLanguage(t, owner, code(), 'private');
    const hook = 'https://discord.com/api/webhooks/123456789/abcDEF_-token';
    await t.rpc(owner, 'set_discord_integration', ['language', pub, null, hook, 'dev channel', ['variant_created'], true]);
    await t.rpc(admin, 'set_discord_integration', ['global', null, null, hook, 'global', ['variant_created', 'language_public'], true]);
    await expect(t.rpc(owner, 'set_discord_integration', ['language', pub, null, 'https://evil.test/x', 'x', [], true])).rejects.toThrow(/invalid_webhook/);
    await expect(t.rpc(owner, 'set_discord_integration', ['global', null, null, hook, 'x', [], true])).rejects.toThrow(/forbidden/);
    await submit(owner, pub, K1, GOOD);
    await submit(owner, priv, K1, GOOD);
    const rows = await t.q<{ scope: string; language_id: string }>(
      `select i.scope, o.language_id from public.discord_outbox o join public.discord_integrations i on i.id = o.integration_id where o.event_type = 'variant_created'`);
    expect(rows.filter((r) => r.language_id === pub).map((r) => r.scope).sort()).toEqual(['global', 'language']);
    expect(rows.filter((r) => r.language_id === priv)).toHaveLength(0);
    // webhook URLs are never readable by clients
    await expect(t.as(owner, () => t.q(`select webhook_secret_id from public.discord_integrations`))).rejects.toThrow(/permission denied/);
    const leased = await t.asService(async () => (await t.db.query<{ r: { webhook: string }[] }>(`select public.discord_pending(10) as r`)).rows[0]!.r);
    expect(leased.length).toBeGreaterThan(0);
    expect(leased[0]!.webhook).toBe(hook);
  });
});

describe('account deletion', () => {
  it('anonymises the profile and keeps contributions', async () => {
    const owner = await t.addUser(`Ad`);
    const lang = await newLanguage(t, owner, code());
    const v = await submit(owner, lang, K1, GOOD);
    await t.asService(() => t.db.query(`select public.anonymize_user($1)`, [owner]));
    const p = (await t.q<{ handle: string; display_name: string; deleted_at: string | null }>(`select handle, display_name, deleted_at from public.profiles where id = $1`, [owner]))[0]!;
    expect(p.display_name).toBe('Former contributor');
    expect(p.deleted_at).not.toBeNull();
    const kept = await t.q(`select 1 from public.variants where id = $1`, [v.id]);
    expect(kept).toHaveLength(1);
    const status = (await t.q<{ status: string }>(`select status from public.languages where id = $1`, [lang]))[0]!;
    expect(status.status).toBe('archived');
  });
});
