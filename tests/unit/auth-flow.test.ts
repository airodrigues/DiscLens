import { env as cfEnv } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as access } from '../../src/routes/api/auth/access/+server';
import { POST as complete } from '../../src/routes/api/auth/complete/+server';
import { POST as identity } from '../../src/routes/api/auth/identity/+server';
import { POST as profile } from '../../src/routes/api/auth/profile/+server';
import { POST as request } from '../../src/routes/api/auth/request/+server';
import { POST as requestDone } from '../../src/routes/api/auth/request-done/+server';
import { POST as sign } from '../../src/routes/api/discogs/sign/+server';
import { decrypt } from '../../src/lib/server/crypto';
import { getUserWithToken } from '../../src/lib/server/db/users';
import { fakeCookies, migrate, TEST_KEY_B64 } from './helpers';

const db = cfEnv.DB;
const e = cfEnv as unknown as Record<string, string | undefined>;
const saved = { mock: e.DISCOGS_MOCK, key: e.TOKEN_ENC_KEY, ck: e.DISCOGS_CONSUMER_KEY, cs: e.DISCOGS_CONSUMER_SECRET };
const ORIGIN = 'http://localhost:4173';
const BASE = `${ORIGIN}/disclens/api`;
type Handler = (event: never) => Promise<Response> | Response;
type Jar = ReturnType<typeof fakeCookies>;

async function call(
	handler: unknown,
	path: string,
	body: unknown,
	opts: { cookies?: Jar; origin?: string | null; user?: unknown; host?: string } = {}
) {
	const base = opts.host ?? BASE;
	const url = new URL(`${base}/${path}`);
	const headers = new Headers({ 'content-type': 'application/json' });
	const origin = opts.origin === undefined ? url.origin : opts.origin;
	if (origin) headers.set('origin', origin);
	const cookies = opts.cookies ?? fakeCookies();
	const res = await (handler as Handler)({
		request: new Request(url, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }),
		url,
		cookies,
		locals: { user: opts.user ?? null }
	} as never);
	return res;
}

const sealed = async (cookies: Jar) => {
	await call(requestDone, 'auth/request-done', { key: 'rt', secret: 'rs' }, { cookies });
	return cookies;
};
const sessionCount = async () => (await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>())!.n;
const IDENT = { id: 4242, username: 'someone' };

beforeAll(async () => {
	await migrate(db);
	e.TOKEN_ENC_KEY = TEST_KEY_B64;
	e.DISCOGS_MOCK = '1';
	e.DISCOGS_CONSUMER_KEY = 'ck';
	e.DISCOGS_CONSUMER_SECRET = 'cs';
});
afterAll(() => {
	e.DISCOGS_MOCK = saved.mock;
	e.TOKEN_ENC_KEY = saved.key;
	e.DISCOGS_CONSUMER_KEY = saved.ck;
	e.DISCOGS_CONSUMER_SECRET = saved.cs;
});

describe('login routes', () => {
	it('request signs request_token with the callback and no token', async () => {
		const res = await call(request, 'auth/request', {});
		expect(res.status).toBe(200);
		const url = new URL(((await res.json()) as { url: string }).url);
		expect(url.pathname).toBe('/disclens/__mock/discogs/oauth/request_token');
		expect(url.searchParams.get('oauth_callback')).toBe(`${ORIGIN}/disclens/auth/callback`);
		expect(url.searchParams.get('oauth_token')).toBeNull();
		expect(url.searchParams.get('oauth_signature')).toBeTruthy();
	});

	it('request-done seals the pair in dl_oauth and answers the mock callback (mock) or the Discogs page (real)', async () => {
		const cookies = fakeCookies();
		const res = await call(requestDone, 'auth/request-done', { key: 'rt', secret: 'rs' }, { cookies });
		const { authorizeUrl } = (await res.json()) as { authorizeUrl: string };
		expect(cookies.sets['dl_oauth'].opts).toMatchObject({ path: '/disclens', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600 });
		expect(cookies.sets['dl_oauth'].value).not.toContain('rs');
		expect(JSON.parse(await decrypt(cookies.sets['dl_oauth'].value, TEST_KEY_B64, 'oauth-cookie'))).toEqual({ key: 'rt', secret: 'rs' });
		const back = new URL(authorizeUrl);
		expect(back.pathname).toBe('/disclens/auth/callback');
		expect(back.searchParams.get('oauth_token')).toBe('rt');
		expect(back.searchParams.get('oauth_verifier')).toBe('mock-verifier');

		const real = await call(requestDone, 'auth/request-done', { key: 'a b', secret: 'rs' }, { host: 'https://example.test/disclens/api' });
		expect(((await real.json()) as { authorizeUrl: string }).authorizeUrl).toBe('https://www.discogs.com/oauth/authorize?oauth_token=a%20b');
	});

	it('access needs the dl_oauth cookie and the same token', async () => {
		expect((await call(access, 'auth/access', { oauthToken: 'rt', verifier: 'v' })).status).toBe(400);
		const cookies = await sealed(fakeCookies());
		expect((await call(access, 'auth/access', { oauthToken: 'attacker', verifier: 'v' }, { cookies })).status).toBe(400);
		expect((await call(access, 'auth/access', { oauthToken: 'rt', verifier: '' }, { cookies })).status).toBe(400);
		expect((await call(access, 'auth/access', 'not json', { cookies })).status).toBe(400);
		const ok = await call(access, 'auth/access', { oauthToken: 'rt', verifier: 'v' }, { cookies });
		expect(ok.status).toBe(200);
		const url = new URL(((await ok.json()) as { url: string }).url);
		expect(url.pathname).toBe('/disclens/__mock/discogs/oauth/access_token');
		expect(url.searchParams.get('oauth_token')).toBe('rt');
		expect(url.searchParams.get('oauth_verifier')).toBe('v');
		expect(cookies.jar.has('dl_oauth')).toBe(true);
	});

	it('identity needs the cookie and signs with the posted token', async () => {
		expect((await call(identity, 'auth/identity', { key: 'ak', secret: 'as' })).status).toBe(400);
		const cookies = await sealed(fakeCookies());
		const ok = await call(identity, 'auth/identity', { key: 'ak', secret: 'as' }, { cookies });
		const url = new URL(((await ok.json()) as { url: string }).url);
		expect(url.pathname).toBe('/disclens/__mock/discogs/oauth/identity');
		expect(url.searchParams.get('oauth_token')).toBe('ak');
		expect(cookies.jar.has('dl_oauth')).toBe(true);
	});

	it('complete creates the account and a session, and the cookie works once', async () => {
		await db.prepare('DELETE FROM sessions').run();
		const cookies = await sealed(fakeCookies());
		const body = { key: 'ak', secret: 'as', identity: IDENT };
		const res = await call(complete, 'auth/complete', body, { cookies });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
		expect(cookies.jar.has('dl_oauth')).toBe(false);
		expect(cookies.jar.has('dl_session')).toBe(true);
		const row = await db.prepare('SELECT id, username, discogs_id FROM users WHERE discogs_id = 4242').first<{ id: number; username: string; discogs_id: number }>();
		expect(row).toMatchObject({ username: 'someone', discogs_id: 4242 });
		const u = await getUserWithToken(db, row!.id);
		expect(JSON.parse(await decrypt(u!.tokenEnc!, TEST_KEY_B64, 'user-token'))).toEqual({ key: 'ak', secret: 'as' });
		expect(await sessionCount()).toBe(1);

		// Replay with the same (now consumed) cookie jar: no cookie, 400, no second session.
		const again = await call(complete, 'auth/complete', body, { cookies });
		expect(again.status).toBe(400);
		expect(await sessionCount()).toBe(1);
	});

	it('complete without the cookie, from another origin or with a bad identity makes no session', async () => {
		await db.prepare('DELETE FROM sessions').run();
		const body = { key: 'bk', secret: 'bs', identity: IDENT };
		expect((await call(complete, 'auth/complete', body)).status).toBe(400);
		const cookies = await sealed(fakeCookies());
		expect((await call(complete, 'auth/complete', body, { cookies, origin: 'https://evil.example' })).status).toBe(403);
		expect((await call(complete, 'auth/complete', body, { cookies, origin: null })).status).toBe(403);
		expect(cookies.jar.has('dl_oauth')).toBe(true);
		for (const identityBad of [{ id: '4242', username: 'x' }, { id: 1.5, username: 'x' }, { id: 5, username: '' }, { id: 5, username: 'x'.repeat(101) }, null]) {
			const c = await sealed(fakeCookies());
			expect((await call(complete, 'auth/complete', { ...body, identity: identityBad }, { cookies: c })).status).toBe(400);
		}
		expect(await sessionCount()).toBe(0);
	});

	it('every login route refuses another Origin', async () => {
		for (const [h, p] of [[request, 'auth/request'], [requestDone, 'auth/request-done'], [access, 'auth/access'], [identity, 'auth/identity'], [profile, 'auth/profile'], [sign, 'discogs/sign']] as const) {
			const res = await call(h, p, {}, { origin: 'https://evil.example' });
			expect(res.status).toBe(403);
			expect(await res.json()).toEqual({ error: 'forbidden' });
		}
	});
});

describe('complete with an existing session', () => {
	const sessionIds = async (userId: number) =>
		(await db.prepare('SELECT id FROM sessions WHERE user_id = ?').bind(userId).all<{ id: string }>()).results.map((r) => r.id);

	it('same discogs_id: token swapped into the same account, old session replaced', async () => {
		await db.prepare('DELETE FROM sessions').run();
		const first = await sealed(fakeCookies());
		await call(complete, 'auth/complete', { key: 'k1', secret: 's1', identity: { id: 7001, username: 'same' } }, { cookies: first });
		const row = (await db.prepare('SELECT id FROM users WHERE discogs_id = 7001').first<{ id: number }>())!;
		const oldSession = first.jar.get('dl_session')!;
		const me = { id: row.id, username: 'same', currency: 'USD', locale: 'pt' };
		const cookies = await sealed(fakeCookies({ dl_session: oldSession }));
		const res = await call(complete, 'auth/complete', { key: 'k2', secret: 's2', identity: { id: 7001, username: 'same' } }, { cookies, user: me });
		expect(res.status).toBe(200);
		expect((await db.prepare('SELECT COUNT(*) AS n FROM users WHERE discogs_id = 7001').first<{ n: number }>())!.n).toBe(1);
		const u = await getUserWithToken(db, row.id);
		expect(JSON.parse(await decrypt(u!.tokenEnc!, TEST_KEY_B64, 'user-token'))).toEqual({ key: 'k2', secret: 's2' });
		const fresh = cookies.jar.get('dl_session')!;
		expect(fresh).not.toBe(oldSession);
		const ids = await sessionIds(row.id);
		expect(ids).toHaveLength(1);
		expect(ids).not.toContain(oldSession);
		expect(ids.length).toBe(1);
	});

	it('different discogs_id: the old session is destroyed and another account is used', async () => {
		await db.prepare('DELETE FROM sessions').run();
		const first = await sealed(fakeCookies());
		await call(complete, 'auth/complete', { key: 'k3', secret: 's3', identity: { id: 7002, username: 'one' } }, { cookies: first });
		const one = (await db.prepare('SELECT id FROM users WHERE discogs_id = 7002').first<{ id: number }>())!;
		const oldSession = first.jar.get('dl_session')!;
		const me = { id: one.id, username: 'one', currency: 'USD', locale: 'pt' };
		const cookies = await sealed(fakeCookies({ dl_session: oldSession }));
		const res = await call(complete, 'auth/complete', { key: 'k4', secret: 's4', identity: { id: 7003, username: 'two' } }, { cookies, user: me });
		expect(res.status).toBe(200);
		const two = (await db.prepare('SELECT id FROM users WHERE discogs_id = 7003').first<{ id: number }>())!;
		expect(two.id).not.toBe(one.id);
		expect(await sessionIds(one.id)).toHaveLength(0);
		expect(await sessionIds(two.id)).toHaveLength(1);
		const u = await getUserWithToken(db, one.id);
		expect(JSON.parse(await decrypt(u!.tokenEnc!, TEST_KEY_B64, 'user-token'))).toEqual({ key: 'k3', secret: 's3' });
	});
});

describe('sign: the tokenless branch is mock-only', () => {
	const seed = { id: 6001, username: 'seeduser', currency: 'BRL', locale: 'pt' };
	const req = { path: '/users/seeduser', query: {} };
	beforeAll(async () => {
		await db.prepare("INSERT OR REPLACE INTO users (id, username, currency, locale, token_enc, created_at) VALUES (6001, 'seeduser', 'BRL', 'pt', NULL, '2026-01-01')").run();
	});

	it('a user without a token on a non-local host is refused, even with DISCOGS_MOCK set', async () => {
		const res = await call(sign, 'discogs/sign', req, { user: seed, host: 'https://toolcraftweb.com/disclens/api' });
		expect([res.status, await res.json()]).toEqual([400, { error: 'not_allowed' }]);
	});

	it('on localhost with the mock on, the URL is the tokenless mock one', async () => {
		const res = await call(sign, 'discogs/sign', req, { user: seed, host: 'http://localhost:5180/disclens/api' });
		expect(res.status).toBe(200);
		const u = new URL(((await res.json()) as { url: string }).url);
		expect(u.pathname).toBe('/disclens/__mock/discogs/users/seeduser');
		expect(u.searchParams.has('oauth_token')).toBe(false);
		expect(u.searchParams.get('oauth_signature')).toBeTruthy();
	});

	it('on localhost without the mock, a tokenless user is refused', async () => {
		e.DISCOGS_MOCK = undefined;
		try {
			const res = await call(sign, 'discogs/sign', req, { user: seed, host: 'http://localhost:5180/disclens/api' });
			expect(res.status).toBe(400);
		} finally {
			e.DISCOGS_MOCK = '1';
		}
	});
});

describe('profile and sign', () => {
	const user = () => db.prepare("SELECT id FROM users WHERE discogs_id = 4242").first<{ id: number }>();

	it('profile needs a session, sets the currency (odd values are ignored) and clears prices when it changes', async () => {
		const id = (await user())!.id;
		const me = { id, username: 'someone', currency: 'USD', locale: 'pt' };
		expect((await call(profile, 'auth/profile', { user: { curr_abbr: 'BRL' } })).status).toBe(401);
		await db.prepare("INSERT OR REPLACE INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 1, 5, 1, '2026-11-15T00:00:00Z')").bind(id).run();
		expect((await call(profile, 'auth/profile', { user: { curr_abbr: 'BRL' } }, { user: me })).status).toBe(200);
		expect((await db.prepare('SELECT currency FROM users WHERE id = ?').bind(id).first<{ currency: string }>())!.currency).toBe('BRL');
		expect((await db.prepare('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = ?').bind(id).first<{ n: number }>())!.n).toBe(0);
		await db.prepare("INSERT OR REPLACE INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 1, 5, 1, '2026-11-15T00:00:00Z')").bind(id).run();
		await call(profile, 'auth/profile', { user: { curr_abbr: 'BRL' } }, { user: { ...me, currency: 'BRL' } });
		expect((await db.prepare('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = ?').bind(id).first<{ n: number }>())!.n).toBe(1);
		for (const odd of [{ curr_abbr: 'real!' }, { curr_abbr: 'brl' }, { curr_abbr: 5 }, {}]) {
			const res = await call(profile, 'auth/profile', { user: odd }, { user: { ...me, currency: 'BRL' } });
			expect(res.status).toBe(200);
			expect((await db.prepare('SELECT currency FROM users WHERE id = ?').bind(id).first<{ currency: string }>())!.currency).toBe('BRL');
			expect((await db.prepare('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = ?').bind(id).first<{ n: number }>())!.n).toBe(1);
		}
		expect((await call(profile, 'auth/profile', {}, { user: { ...me, currency: 'BRL' } })).status).toBe(200);
	});

	it('sign needs a session and only signs the allowlist for that account', async () => {
		const me = { id: (await user())!.id, username: 'someone', currency: 'BRL', locale: 'pt' };
		expect((await call(sign, 'discogs/sign', { path: '/users/someone', query: {} })).status).toBe(401);
		const ok = await call(sign, 'discogs/sign', { path: '/users/someone', query: {} }, { user: me });
		expect(ok.status).toBe(200);
		expect(new URL(((await ok.json()) as { url: string }).url).pathname).toBe('/disclens/__mock/discogs/users/someone');
		for (const bad of [{ path: '/users/other', query: {} }, { path: '/nope', query: {} }, { path: '/users/someone/wants', query: { page: 0 } }, { path: 5 }, 'x']) {
			const res = await call(sign, 'discogs/sign', bad, { user: me });
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error: 'not_allowed' });
		}
	});
});
