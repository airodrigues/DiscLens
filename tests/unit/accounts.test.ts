import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findOrCreateAccount, ipKey, issueDeviceCode, redeemDeviceCode, tokenHash } from '../../src/lib/server/db/accounts';
import { decrypt } from '../../src/lib/server/crypto';
import { migrate, TEST_KEY_B64 } from './helpers';

const db = env.DB;
const tokA = { key: 'key-a', secret: 'secret-a' };
const tokB = { key: 'key-b', secret: 'secret-b' };
const tokC = { key: 'key-c', secret: 'secret-c' };

async function userRow(id: number) {
	return db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<Record<string, unknown>>();
}

beforeAll(async () => {
	await migrate(db);
});
beforeEach(async () => {
	await db.prepare('DELETE FROM device_code_failures').run();
	await db.prepare('DELETE FROM device_codes').run();
	await db.prepare("DELETE FROM users WHERE token_hash IS NOT NULL OR discogs_id IS NOT NULL").run();
});

describe('tokenHash', () => {
	it('is the hex SHA-256 of key + newline + secret', async () => {
		const expected = Array.from(
			new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('key-a\nsecret-a'))),
			(b) => b.toString(16).padStart(2, '0')
		).join('');
		expect(await tokenHash(tokA)).toBe(expected);
	});
});

describe('findOrCreateAccount', () => {
	it('creates a new user for an unknown token', async () => {
		const r = await findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 4242);
		expect(r.created).toBe(true);
		const row = await userRow(r.userId);
		expect(row).toMatchObject({ username: '', currency: 'USD', discogs_id: 4242, token_hash: await tokenHash(tokA) });
		expect(await decrypt(row!.token_enc as string, TEST_KEY_B64, 'user-token')).toBe(JSON.stringify(tokA));
	});

	it('a hash match returns that account and leaves its stored token untouched', async () => {
		const first = await findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 4242);
		const before = (await userRow(first.userId))!.token_enc;
		const again = await findOrCreateAccount(db, TEST_KEY_B64, tokA, { userId: 12345, discogsId: 4242 }, 4242);
		expect(again).toEqual({ userId: first.userId, created: false });
		expect((await userRow(first.userId))!.token_enc).toBe(before);
	});

	it('a new token from the logged-in account with the same Discogs id is stored on that account', async () => {
		const first = await findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 4242);
		const r = await findOrCreateAccount(db, TEST_KEY_B64, tokB, { userId: first.userId, discogsId: 4242 }, 4242);
		expect(r).toEqual({ userId: first.userId, created: false });
		const row = await userRow(first.userId);
		expect(row!.token_hash).toBe(await tokenHash(tokB));
		expect(await decrypt(row!.token_enc as string, TEST_KEY_B64, 'user-token')).toBe(JSON.stringify(tokB));
	});

	it('a different Discogs id, an unknown claim or no current account creates a new user', async () => {
		const first = await findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 4242);
		const other = await findOrCreateAccount(db, TEST_KEY_B64, tokB, { userId: first.userId, discogsId: 4242 }, 9999);
		expect(other.created).toBe(true);
		expect(other.userId).not.toBe(first.userId);
		const unknown = await findOrCreateAccount(db, TEST_KEY_B64, tokC, { userId: first.userId, discogsId: null }, null);
		expect(unknown.created).toBe(true);
		expect(unknown.userId).not.toBe(first.userId);
		expect((await userRow(first.userId))!.token_hash).toBe(await tokenHash(tokA));
	});
});

describe('findOrCreateAccount races', () => {
	it('two parallel completes of one token end in one account', async () => {
		const [a, b] = await Promise.all([
			findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 4242),
			findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 4242)
		]);
		expect(a.userId).toBe(b.userId);
		const n = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE token_hash = ?').bind(await tokenHash(tokA)).first<{ n: number }>();
		expect(n!.n).toBe(1);
	});

	it('a token swap onto an account that no longer exists creates a new account', async () => {
		const r = await findOrCreateAccount(db, TEST_KEY_B64, tokB, { userId: 987654, discogsId: 4242 }, 4242);
		expect(r.created).toBe(true);
		expect(r.userId).not.toBe(987654);
		expect((await userRow(r.userId))!.token_hash).toBe(await tokenHash(tokB));
	});
});

describe('device codes', () => {
	let userId: number;
	beforeEach(async () => {
		userId = (await findOrCreateAccount(db, TEST_KEY_B64, tokA, null, 4242)).userId;
		await db.prepare('DELETE FROM device_codes').run();
	});

	it('issues 6 digits, stores only a hash, and drops the previous code of the user', async () => {
		const a = await issueDeviceCode(db, userId);
		expect(a.code).toMatch(/^\d{6}$/);
		const stored = await db.prepare('SELECT code_hash FROM device_codes').all<{ code_hash: string }>();
		expect(stored.results.length).toBe(1);
		expect(stored.results[0].code_hash).not.toContain(a.code);
		expect(stored.results[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
		const b = await issueDeviceCode(db, userId);
		const n = await db.prepare('SELECT COUNT(*) AS n FROM device_codes').first<{ n: number }>();
		expect(n!.n).toBe(1);
		if (a.code !== b.code) expect(await redeemDeviceCode(db, a.code)).toBe('invalid');
	});

	it('works once', async () => {
		const { code } = await issueDeviceCode(db, userId);
		expect(await redeemDeviceCode(db, code)).toBe(userId);
		expect(await redeemDeviceCode(db, code)).toBe('invalid');
	});

	it('fails after 10 minutes', async () => {
		const { code } = await issueDeviceCode(db, userId);
		expect(await redeemDeviceCode(db, code, new Date(Date.now() + 10 * 60_000 + 1000))).toBe('invalid');
	});

	it('treats malformed input as invalid', async () => {
		expect(await redeemDeviceCode(db, 'abc')).toBe('invalid');
	});

	it('answers rate_limited after 30 failures in a window, even for a correct code', async () => {
		const { code } = await issueDeviceCode(db, userId);
		const now = new Date('2030-01-01T10:03:00Z');
		const wrong = code === '000000' ? '000001' : '000000';
		// Different addresses, so only the global cap is in play.
		for (let i = 0; i < 30; i++) expect(await redeemDeviceCode(db, wrong, now, `10.0.0.${i}`)).toBe('invalid');
		expect(await redeemDeviceCode(db, wrong, now, '10.1.0.1')).toBe('rate_limited');
		expect(await redeemDeviceCode(db, code, new Date(now.getTime() + 60_000), '10.1.0.2')).toBe('rate_limited');
		// The next 10-minute window starts clean (the code itself has expired by then, so it is just invalid).
		expect(await redeemDeviceCode(db, wrong, new Date('2030-01-01T10:10:00Z'), '10.1.0.3')).toBe('invalid');
	});

	it('one address is limited after 10 failures in a window while everybody else can still link a device', async () => {
		const now = new Date('2030-03-03T10:03:00Z');
		const { code } = await issueDeviceCode(db, userId, now);
		const wrong = code === '000000' ? '000001' : '000000';
		for (let i = 0; i < 10; i++) expect(await redeemDeviceCode(db, wrong, now, '203.0.113.7')).toBe('invalid');
		expect(await redeemDeviceCode(db, wrong, now, '203.0.113.7')).toBe('rate_limited');
		expect(await redeemDeviceCode(db, code, now, '203.0.113.7')).toBe('rate_limited'); // even the right code
		expect(await redeemDeviceCode(db, code, now, '198.51.100.9')).toBe(userId); // another address is fine
	});


	it('parallel bad guesses cannot exceed the 30 failure limit', async () => {
		const now = new Date('2030-02-02T10:03:00Z');
		const results = await Promise.all(Array.from({ length: 40 }, (_, i) => redeemDeviceCode(db, '000000', now, `10.2.0.${i}`)));
		expect(results.filter((r) => r !== 'rate_limited').length).toBeLessThanOrEqual(30);
		expect(results.filter((r) => r === 'rate_limited').length).toBeGreaterThanOrEqual(10);
	});
});


describe('per-address failure key', () => {
	it('reduces IPv6 to the /64 prefix and leaves IPv4 alone', () => {
		expect(ipKey('10.0.0.7')).toBe('10.0.0.7');
		expect(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(ipKey('2001:DB8:1:2::1'));
		expect(ipKey('2001:db8:1:2::1')).not.toBe(ipKey('2001:db8:1:3::1'));
		expect(ipKey('2001:db8::1')).toBe('2001:0db8:0000:0000::/64');
	});
	it('two addresses of one /64 share the failure limit', async () => {
		const now = new Date('2031-02-03T10:00:00Z');
		for (let i = 0; i < 10; i++) expect(await redeemDeviceCode(db, '000000', now, `2001:db8:5:6::${i + 1}`)).toBe('invalid');
		expect(await redeemDeviceCode(db, '000000', now, '2001:db8:5:6:ffff:eeee:dddd:cccc')).toBe('rate_limited');
		expect(await redeemDeviceCode(db, '000000', now, '2001:db8:5:7::1')).toBe('invalid'); // another /64
	});
});
