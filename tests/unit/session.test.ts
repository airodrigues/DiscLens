import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSession, destroySession, readSession } from '../../src/lib/server/session';
import { deleteUser, getUserById, getUserWithToken, upsertUser } from '../../src/lib/server/db/users';
import { fakeCookies, migrate } from './helpers';

const db = env.DB;
beforeAll(async () => {
	await migrate(db);
	await upsertUser(db, { id: 500, username: 'sess-user', currency: 'EUR', tokenEnc: 'ENCRYPTED' });
});
beforeEach(async () => {
	await db.prepare('DELETE FROM sessions').run();
});
const jar = (init?: Record<string, string>) => fakeCookies(init);

describe('session', () => {
	it('creates a session with the required cookie attributes and reads it back', async () => {
		const cookies = jar();
		await createSession(db, 500, cookies);
		const set = cookies.sets['dl_session'];
		expect(set.opts).toMatchObject({
			path: '/disclens',
			httpOnly: true,
			secure: true,
			sameSite: 'lax',
			maxAge: 365 * 86400
		});
		expect(set.value).toMatch(/^[0-9a-f]{64}$/);
		expect((await readSession(db, cookies))?.username).toBe('sess-user');
		const row = await db.prepare('SELECT id FROM sessions WHERE user_id = 500').first<{ id: string }>();
		expect(row?.id).not.toBe(set.value); // only a hash of the id is stored
	});

	it('returns null without a cookie or with an unknown id', async () => {
		expect(await readSession(db, jar())).toBeNull();
		expect(await readSession(db, jar({ dl_session: 'ab'.repeat(32) }))).toBeNull();
	});

	it('returns null for an expired session and deletes it', async () => {
		const cookies = jar();
		await createSession(db, 500, cookies);
		await db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
		expect(await readSession(db, cookies)).toBeNull();
		const n = await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>();
		expect(n?.n).toBe(0);
	});

	it('destroySession removes the row and the cookie', async () => {
		const cookies = jar();
		await createSession(db, 500, cookies);
		await destroySession(db, cookies);
		expect(cookies.jar.has('dl_session')).toBe(false);
		const n = await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>();
		expect(n?.n).toBe(0);
	});
});

describe('session lifetime', () => {
	const daysLeft = async () => {
		const row = await db.prepare('SELECT expires_at FROM sessions WHERE user_id = 500').first<{ expires_at: string }>();
		return (new Date(row!.expires_at).getTime() - Date.now()) / 86400_000;
	};
	const setLeft = (days: number) =>
		db.prepare('UPDATE sessions SET expires_at = ?').bind(new Date(Date.now() + days * 86400_000).toISOString()).run();

	it('lasts 365 days', async () => {
		await createSession(db, 500, jar());
		expect(await daysLeft()).toBeGreaterThan(364.9);
	});

	it('extends to 365 days (row and cookie) only when fewer than 300 remain', async () => {
		const cookies = jar();
		await createSession(db, 500, cookies);
		delete cookies.sets['dl_session'];
		await setLeft(330);
		await readSession(db, cookies);
		expect(await daysLeft()).toBeLessThan(331);
		expect(cookies.sets['dl_session']).toBeUndefined();
		await setLeft(250);
		expect((await readSession(db, cookies))?.username).toBe('sess-user');
		expect(await daysLeft()).toBeGreaterThan(364.9);
		expect(cookies.sets['dl_session'].opts).toMatchObject({ maxAge: 365 * 86400, path: '/disclens' });
	});
});

describe('users with tokens', () => {
	it('getUserById never exposes the token', async () => {
		const u = await getUserById(db, 500);
		expect(u).toEqual({ id: 500, username: 'sess-user', currency: 'EUR', locale: 'pt' });
		expect(JSON.stringify(u)).not.toContain('ENCRYPTED');
		expect(Object.keys(u!).some((k) => /token/i.test(k))).toBe(false);
	});

	it('getUserWithToken returns the encrypted token', async () => {
		expect((await getUserWithToken(db, 500))?.tokenEnc).toBe('ENCRYPTED');
		expect(await getUserWithToken(db, 501)).toBeNull();
	});

	it("upsertUser (a successful login) deletes the user's job_state row and leaves other users' rows alone", async () => {
		await upsertUser(db, { id: 501, username: 'other', currency: 'USD', tokenEnc: 'E3' });
		await db
			.prepare("INSERT OR REPLACE INTO job_state (user_id, served_at, enrich_done, snap_day, unpriced_done, stale_day, auth_failed_at) VALUES (500, 'x', 1, 'd', 1, 'd', 'f'), (501, 'x', 1, 'd', 1, 'd', 'f')")
			.run();
		await upsertUser(db, { id: 500, username: 'sess-user', currency: 'EUR', tokenEnc: 'FRESH' });
		expect(await db.prepare('SELECT user_id FROM job_state ORDER BY user_id').all()).toMatchObject({ results: [{ user_id: 501 }] });
		await db.prepare('DELETE FROM job_state').run();
		await deleteUser(db, 501);
	});

	it('upsertUser updates an existing user and deleteUser cascades sessions', async () => {
		await upsertUser(db, { id: 500, username: 'renamed', currency: 'USD', tokenEnc: 'E2' });
		expect(await getUserById(db, 500)).toMatchObject({ username: 'renamed', currency: 'USD' });
		await createSession(db, 500, jar());
		await deleteUser(db, 500);
		expect(await getUserById(db, 500)).toBeNull();
		const n = await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = 500').first<{ n: number }>();
		expect(n?.n).toBe(0);
	});
});
