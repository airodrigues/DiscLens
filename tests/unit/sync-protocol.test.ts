import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getFolders, getShell } from '../../src/lib/server/db/library';
import { getSyncState, releaseSyncLock } from '../../src/lib/server/db/sync';
import { upsertUser } from '../../src/lib/server/db/users';
import { createDiscogsClient } from './support/discogs-client';
import { createMockFetch } from '../../src/lib/server/discogs/mock';
import { allowedRequest, type DiscogsQuery } from '../../src/lib/server/discogs/sign';
import { applySyncResponses, nextSyncRequests, SyncBusyError, type SyncResponse } from '../../src/lib/server/sync';
import type { User } from '../../src/lib/types';
import { migrate } from './helpers';
import { answer, plainSigner } from './sync-helpers';

// The two halves of a sync step as the browser drives them: next (claim + signed URLs), then apply (validate + write).
const db = env.DB;
const user: User = { id: 9001, username: 'mockuser', currency: 'BRL', locale: 'pt' };
const mock = () => createDiscogsClient({ consumerKey: 'k', consumerSecret: 's', fetch: createMockFetch() });
const count = async (sql: string) => (await db.prepare(sql).first<{ n: number }>())!.n;

const nowMs = (plus: number) => Date.now() + plus;
const next = async (atMs?: number, who: User = user) => {
	const n = await nextSyncRequests(db, who, plainSigner, atMs);
	if (n === 'busy') throw new Error('busy');
	return n;
};
const answers = (urls: string[]) => Promise.all(urls.map((u) => answer(mock(), u)));
const failed = (status: number): SyncResponse => ({ status, body: null });

beforeAll(() => migrate(db));
beforeEach(async () => {
	await db.batch([db.prepare('DELETE FROM users'), db.prepare('DELETE FROM releases')]);
	await upsertUser(db, { id: user.id, username: user.username, currency: 'BRL', tokenEnc: 'x' });
});

describe('next', () => {
	it('hands out the folders step with two URLs (profile, folders) and one URL for every other phase', async () => {
		let n = await next();
		expect(n).toMatchObject({ phase: 'folders', page: 1 });
		expect(n.urls).toEqual(['https://api.discogs.com/users/mockuser', 'https://api.discogs.com/users/mockuser/collection/folders']);
		const seen = [`${n.phase}:${n.page}:${n.urls.length}`];
		while (n.phase !== 'value') {
			await applySyncResponses(db, user, n, await answers(n.urls));
			n = await next();
			seen.push(`${n.phase}:${n.page}:${n.urls.length}`);
		}
		expect(seen).toEqual(['folders:1:2', 'collection:1:1', 'collection:2:1', 'wants:1:1', 'value:1:1']);
	});

	it('every URL it produces passes the signing allowlist, also for a name that needs encoding', async () => {
		const odd: User = { id: 9003, username: 'Dj Ana/Br', currency: 'BRL', locale: 'pt' };
		await upsertUser(db, { id: odd.id, username: odd.username, currency: 'BRL', tokenEnc: 'x' });
		for (const who of [user, odd]) {
			const asked: Array<[string, DiscogsQuery]> = [];
			const signer = async (p: string, q: DiscogsQuery) => (asked.push([p, q]), plainSigner(p, q));
			// Walk every phase; the odd name has no fixtures, so it only walks the first step and then fails it.
			for (let i = 0; i < 12; i++) {
				const n = await nextSyncRequests(db, who, signer);
				if (n === 'busy') throw new Error('busy');
				const responses = who === user ? await answers(n.urls) : n.urls.map(() => failed(0));
				const p = await applySyncResponses(db, who, n, responses);
				if (p.phase === 'done' || p.error) break;
			}
			expect(asked.length).toBeGreaterThanOrEqual(who === user ? 6 : 2);
			if (who === user) expect(new Set(asked.map(([p]) => p.split('/').slice(3).join('/'))).size).toBe(5);
			for (const [p, q] of asked) expect(allowedRequest(p, q, { username: who.username, currency: who.currency })).toBe(true);
		}
	});

	it('is busy while the lock is fresh', async () => {
		await next();
		expect(await nextSyncRequests(db, user, plainSigner)).toBe('busy');
	});
});

describe('apply', () => {
	it('a step for another phase or page than the claimed one is refused and changes nothing', async () => {
		const n = await next(); // folders:1
		const body = { pagination: { page: 2, pages: 2, items: 150 }, releases: [] };
		await expect(applySyncResponses(db, user, { phase: 'collection', page: 2, token: n.token }, [{ status: 200, body }])).rejects.toBeInstanceOf(SyncBusyError);
		await expect(applySyncResponses(db, user, { ...n, page: 2 }, [{ status: 200, body: {} }, { status: 200, body: {} }])).rejects.toBeInstanceOf(SyncBusyError);
		expect(await getSyncState(db, user.id)).toMatchObject({ phase: 'folders', page: 1, error: null });
		expect(await count('SELECT COUNT(*) AS n FROM collection_items')).toBe(0);
	});

	it('a stale tab posting after a takeover with the same phase and page is refused, and the newer claim stands', async () => {
		const a = await next(nowMs(0)); // tab A claims folders:1
		const b = await next(nowMs(20_000)); // A stalled past the TTL; tab B takes over the very same step
		expect(b.token).not.toBe(a.token);
		await expect(applySyncResponses(db, user, a, await answers(a.urls))).rejects.toBeInstanceOf(SyncBusyError);
		expect(await getFolders(db, user.id)).toEqual([]);
		expect(await getSyncState(db, user.id)).toMatchObject({ phase: 'folders', page: 1 });
		expect(await applySyncResponses(db, user, b, await answers(b.urls))).toMatchObject({ phase: 'collection', error: null });
	});

	it('a step without any claim is refused', async () => {
		await expect(applySyncResponses(db, user, { phase: 'folders', page: 1, token: 'x' }, [])).rejects.toBeInstanceOf(SyncBusyError);
	});

	it('garbage bodies fail the step as unknown and write nothing', async () => {
		const n = await next();
		const p = await applySyncResponses(db, user, n, [{ status: 200, body: 'junk' }, { status: 200, body: { nope: true } }]);
		expect(p).toMatchObject({ phase: 'folders', error: 'unknown' });
		expect(await getFolders(db, user.id)).toEqual([]);
		// the wrong number of responses is garbage too, and the step stays retryable
		const again = await next();
		expect(await applySyncResponses(db, user, again, [])).toMatchObject({ error: 'unknown' });
		expect((await next()).phase).toBe('folders');
	});

	it.each([
		[0, 'rate_limited'],
		[429, 'rate_limited'],
		[401, 'unauthorized'],
		[500, 'discogs_unavailable'],
		[503, 'discogs_unavailable'],
		[404, 'unknown'],
		[403, 'unknown']
	])('a folders response with status %i fails as %s and releases the lock', async (status, code) => {
		const n = await next();
		const profile = await answer(mock(), n.urls[0]);
		expect(await applySyncResponses(db, user, n, [profile, failed(status)])).toEqual({ phase: 'folders', page: 1, pages: null, error: code });
		expect((await getSyncState(db, user.id))!.error).toBe(code);
		expect((await next()).phase).toBe('folders'); // retry right away
	});

	it('an aborted collection page 2 (status 0) fails as rate_limited, keeps page 1 and resumes at page 2', async () => {
		let n = await next();
		while (!(n.phase === 'collection' && n.page === 2)) {
			await applySyncResponses(db, user, n, await answers(n.urls));
			n = await next();
		}
		expect(await applySyncResponses(db, user, n, [failed(0)])).toEqual({ phase: 'collection', page: 2, pages: 2, error: 'rate_limited' });
		expect((await getShell(db, user.id)).counts).toMatchObject({ collection: 100 });
		expect(await next()).toMatchObject({ phase: 'collection', page: 2 });
	});
});

describe('currency in the folders step', () => {
	const currencyOf = async () => (await db.prepare('SELECT currency FROM users WHERE id = ?').bind(user.id).first<{ currency: string }>())!.currency;

	it('a changed currency in the profile response clears prices and updates the currency, and the step goes on', async () => {
		await db.prepare("UPDATE users SET currency = 'EUR' WHERE id = ?").bind(user.id).run();
		await db
			.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 777, 12, 3, '2026-01-01T00:00:00Z')")
			.bind(user.id)
			.run();
		const n = await next();
		const p = await applySyncResponses(db, user, n, [{ status: 200, body: { curr_abbr: 'BRL' } }, await answer(mock(), n.urls[1])]);
		expect(p).toMatchObject({ phase: 'collection', error: null });
		expect(await currencyOf()).toBe('BRL');
		expect(await count(`SELECT COUNT(*) AS n FROM release_prices WHERE user_id = ${user.id}`)).toBe(0);
	});

	it.each([
		['an invalid folders body', { status: 200, body: { nope: true } }],
		['a failed folders response', failed(500)]
	])('%s leaves the currency and the prices alone even when the profile says otherwise', async (_name, folders) => {
		await db.prepare("UPDATE users SET currency = 'EUR' WHERE id = ?").bind(user.id).run();
		await db
			.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 777, 12, 3, '2026-01-01T00:00:00Z')")
			.bind(user.id)
			.run();
		const n = await next();
		const p = await applySyncResponses(db, user, n, [{ status: 200, body: { curr_abbr: 'BRL' } }, folders]);
		expect(p.error).not.toBeNull();
		expect(await currencyOf()).toBe('EUR');
		expect(await count(`SELECT COUNT(*) AS n FROM release_prices WHERE user_id = ${user.id}`)).toBe(1);
	});

	it('a stale step does not change the currency either', async () => {
		await db.prepare("UPDATE users SET currency = 'EUR' WHERE id = ?").bind(user.id).run();
		const n = await next();
		await releaseSyncLock(db, user.id);
		await next(); // a newer claim
		await expect(applySyncResponses(db, user, n, [{ status: 200, body: { curr_abbr: 'BRL' } }, await answer(mock(), n.urls[1])])).rejects.toBeInstanceOf(SyncBusyError);
		expect(await currencyOf()).toBe('EUR');
	});

	it.each([
		['a failed profile response', failed(500)],
		['a network error', failed(0)],
		['an odd currency', { status: 200, body: { curr_abbr: 'brl' } }],
		['a non-object body', { status: 200, body: 'x' }]
	])('%s leaves the currency alone and the sync goes on', async (_name, profile) => {
		await db.prepare("UPDATE users SET currency = 'EUR' WHERE id = ?").bind(user.id).run();
		const n = await next();
		const p = await applySyncResponses(db, user, n, [profile, await answer(mock(), n.urls[1])]);
		expect(p).toMatchObject({ phase: 'collection', error: null });
		expect(await currencyOf()).toBe('EUR');
	});
});

describe('releaseSyncLock', () => {
	it('lets the next claim go through right away (logout does not leave a 30 s wait behind)', async () => {
		await next();
		expect(await nextSyncRequests(db, user, plainSigner)).toBe('busy');
		await releaseSyncLock(db, user.id);
		expect(await nextSyncRequests(db, user, plainSigner)).toMatchObject({ phase: 'folders', page: 1 });
	});
});
