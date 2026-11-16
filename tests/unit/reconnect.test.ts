import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findOrCreateAccount } from '../../src/lib/server/db/accounts';
import { needsReconnect } from '../../src/lib/server/db/users';
import { createSession, SESSION_COOKIE } from '../../src/lib/server/session';
import { nextSyncRequests } from '../../src/lib/server/sync';
import { POST as workDone } from '../../src/routes/api/work/done/+server';
import { POST as syncStep } from '../../src/routes/api/sync/step/+server';
import { POST as redeem } from '../../src/routes/api/device/redeem/+server';
import { fakeCookies, migrate, TEST_KEY_B64 } from './helpers';
import { plainSigner } from './sync-helpers';

const db = env.DB;
const ORIGIN = 'http://localhost:4173';
const user = { id: 8801, username: 'rc', currency: 'USD', locale: 'pt' as const };

const post = (handler: unknown, path: string, body: unknown, cookies = fakeCookies(), headers: Record<string, string> = {}) => {
	const url = new URL(`${ORIGIN}/disclens/api/${path}`);
	return (handler as (e: unknown) => Promise<Response>)({
		locals: { user },
		cookies,
		request: new Request(url, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
		url
	});
};

beforeAll(() => migrate(db));
beforeEach(async () => {
	await db.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
	await db.prepare("INSERT INTO users (id, username, currency, locale, discogs_id, created_at) VALUES (?, 'rc', 'USD', 'pt', 4242, ?)").bind(user.id, new Date().toISOString()).run();
});

describe('an inferred Discogs 401 flags the account and keeps the session', () => {
	it('work/done', async () => {
		const cookies = fakeCookies();
		await createSession(db, user.id, cookies);
		const res = await post(workDone, 'work/done', { results: [{ kind: 'price', releaseId: 1, status: 401, body: null, currency: 'USD' }] }, cookies);
		expect([res.status, await res.json()]).toEqual([403, { error: 'reconnect_needed' }]);
		expect(cookies.jar.has(SESSION_COOKIE)).toBe(true);
		expect((await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').bind(user.id).first<{ n: number }>())!.n).toBe(1);
		expect(await needsReconnect(db, user.id)).toBe(true);
	});

	it('sync/step', async () => {
		const cookies = fakeCookies();
		await createSession(db, user.id, cookies);
		const claim = await nextSyncRequests(db, user, plainSigner);
		if (claim === 'busy') throw new Error('busy');
		const res = await post(syncStep, 'sync/step', { phase: claim.phase, page: claim.page, token: claim.token, responses: claim.urls.map(() => ({ status: 401, body: null })) }, cookies);
		expect([res.status, await res.json()]).toEqual([403, { error: 'reconnect_needed' }]);
		expect(cookies.jar.has(SESSION_COOKIE)).toBe(true);
		expect(await needsReconnect(db, user.id)).toBe(true);
	});
});

describe('the token swap of a reconnect', () => {
	it('keeps the account id and clears the flag', async () => {
		const tokA = { key: 'ka', secret: 'sa' };
		const first = await findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 6001);
		await db.prepare('UPDATE users SET reconnect_needed_at = ? WHERE id = ?').bind('2026-11-15T00:00:00Z', first.userId).run();
		expect(await needsReconnect(db, first.userId)).toBe(true);
		const again = await findOrCreateAccount(db, TEST_KEY_B64, { key: 'kb', secret: 'sb' }, { userId: first.userId, discogsId: 6001 }, 6001);
		expect(again).toEqual({ userId: first.userId, created: false });
		expect(await needsReconnect(db, first.userId)).toBe(false);
		await db.prepare('DELETE FROM users WHERE id = ?').bind(first.userId).run();
	});
});

describe('device/redeem', () => {
	it('destroys the session of a device that was already signed in (M3)', async () => {
		const cookies = fakeCookies();
		await createSession(db, user.id, cookies);
		const old = cookies.jar.get(SESSION_COOKIE);
		const { issueDeviceCode } = await import('../../src/lib/server/db/accounts');
		const { code } = await issueDeviceCode(db, user.id);
		const res = await post(redeem, 'device/redeem', { code }, cookies);
		expect(res.status).toBe(200);
		expect(cookies.jar.get(SESSION_COOKIE)).not.toBe(old);
		expect((await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').bind(user.id).first<{ n: number }>())!.n).toBe(1);
	});

	it('refuses a body over 64 KB with 413 (M1)', async () => {
		const res = await post(redeem, 'device/redeem', { code: '1'.repeat(70 * 1024) });
		expect(res.status).toBe(413);
	});

	it('limits one address after 10 failures through the route, keyed by CF-Connecting-IP (M2)', async () => {
		for (let i = 0; i < 10; i++) expect((await post(redeem, 'device/redeem', { code: '000000' }, fakeCookies(), { 'cf-connecting-ip': '203.0.113.50' })).status).toBe(400);
		expect((await post(redeem, 'device/redeem', { code: '000000' }, fakeCookies(), { 'cf-connecting-ip': '203.0.113.50' })).status).toBe(429);
		expect((await post(redeem, 'device/redeem', { code: '000000' }, fakeCookies(), { 'cf-connecting-ip': '203.0.113.51' })).status).toBe(400);
		await db.prepare('DELETE FROM device_code_failures').run();
	});
});
