import { env as cfEnv } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { beginLogin, completeLogin } from '../../src/lib/server/auth-flow';
import { getUserWithToken } from '../../src/lib/server/db/users';
import { decrypt } from '../../src/lib/server/crypto';
import { fakeCookies, migrate, TEST_KEY_B64 } from './helpers';

const db = cfEnv.DB;
const env = {
	DISCOGS_CONSUMER_KEY: 'k',
	DISCOGS_CONSUMER_SECRET: 's',
	TOKEN_ENC_KEY: TEST_KEY_B64,
	DISCOGS_MOCK: '1',
	ALLOW_MOCK: '1'
};
const CALLBACK = 'http://localhost:4173/disclens/auth/callback';
const jar = (init?: Record<string, string>) => fakeCookies(init);
const sessionCount = async () => (await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>())!.n;

beforeAll(() => migrate(db));

describe('login flow (mock mode)', () => {
	it('begins with an encrypted, scoped dl_oauth cookie and completes into a session', async () => {
		const cookies = jar();
		const url = await beginLogin(env, cookies, CALLBACK);
		expect(cookies.sets['dl_oauth'].opts).toMatchObject({
			path: '/disclens',
			httpOnly: true,
			secure: true,
			sameSite: 'lax',
			maxAge: 600
		});
		expect(cookies.sets['dl_oauth'].value).not.toContain('mock-request');
		const token = new URL(url).searchParams.get('oauth_token')!;
		expect(await completeLogin(env, db, cookies, { oauthToken: token, verifier: 'v' })).toBe(true);
		expect(cookies.jar.has('dl_oauth')).toBe(false);
		expect(cookies.jar.has('dl_session')).toBe(true);
		const u = await getUserWithToken(db, 9001);
		expect(u?.user).toMatchObject({ username: 'mockuser', currency: 'BRL' });
		expect(JSON.parse(await decrypt(u!.tokenEnc!, TEST_KEY_B64, 'user-token'))).toHaveProperty('key');
	});

	it('mismatched oauth_token fails, clears the cookie and creates no session', async () => {
		await db.prepare('DELETE FROM sessions').run();
		const cookies = jar();
		await beginLogin(env, cookies, CALLBACK);
		expect(await completeLogin(env, db, cookies, { oauthToken: 'attacker-token', verifier: 'v' })).toBe(false);
		expect(cookies.jar.has('dl_oauth')).toBe(false);
		expect(await sessionCount()).toBe(0);
	});

	it('fails without the dl_oauth cookie or without a verifier', async () => {
		expect(await completeLogin(env, db, jar(), { oauthToken: 'mock-request-token', verifier: 'v' })).toBe(false);
		const cookies = jar();
		await beginLogin(env, cookies, CALLBACK);
		expect(await completeLogin(env, db, cookies, { oauthToken: 'mock-request-token', verifier: '' })).toBe(false);
		expect(await sessionCount()).toBe(0);
	});
});
