import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '../../src/lib/server/crypto';
import { lookSql, parseTickSize, runTick } from '../../src/lib/server/jobs/tick';
import { migrate, TEST_KEY_B64 } from './helpers';

const db = env.DB;
const NOW = new Date('2026-11-14T12:00:00.000Z');
const TODAY = '2026-11-14';
const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

interface Call {
	id: number;
	currency: string | null;
	token: string;
}
type Reply = { status?: number; body?: Record<string, unknown>; remaining?: number; throws?: boolean };

/** Fake Discogs: records every /releases call; `reply` may override the answer per call. */
function fakeFetch(reply: (c: Call, n: number) => Reply | void = () => {}) {
	const calls: Call[] = [];
	const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url);
		const auth = new Headers(init?.headers).get('authorization') ?? '';
		const call: Call = {
			id: Number(/\/releases\/(\d+)$/.exec(url.pathname)![1]),
			currency: url.searchParams.get('curr_abbr'),
			token: /oauth_token="([^"]*)"/.exec(auth)?.[1] ?? ''
		};
		calls.push(call);
		const r = reply(call, calls.length) ?? {};
		if (r.throws) throw new TypeError('fetch failed');
		const headers = {
			'content-type': 'application/json',
			'x-discogs-ratelimit': '60',
			'x-discogs-ratelimit-used': '1',
			'x-discogs-ratelimit-remaining': String(r.remaining ?? 50)
		};
		const status = r.status ?? 200;
		const body = { id: call.id, ...(r.body ?? { country: 'Brazil', lowest_price: call.id / 10, num_for_sale: 3 }) };
		return new Response(status === 200 ? JSON.stringify(body) : '{}', { status, headers });
	}) as typeof fetch;
	return { calls, fetch: fetchFn };
}

/** The test database, but any prepared statement binding more than 100 parameters fails (D1's limit). */
const strictDb = new Proxy(db, {
	get(target, prop) {
		const v = Reflect.get(target, prop, target);
		if (prop !== 'prepare') return typeof v === 'function' ? v.bind(target) : v;
		return (sql: string) => {
			const stmt = target.prepare(sql);
			return new Proxy(stmt, {
				get(t, p) {
					const m = Reflect.get(t, p, t);
					if (p === 'bind') {
						return (...args: unknown[]) => {
							if (args.length > 100) throw new Error(`statement binds ${args.length} parameters`);
							return t.bind(...args);
						};
					}
					return typeof m === 'function' ? m.bind(t) : m;
				}
			});
		};
	}
});

const tickEnv = { DB: db, DISCOGS_CONSUMER_KEY: 'ck', DISCOGS_CONSUMER_SECRET: 'cs', TOKEN_ENC_KEY: TEST_KEY_B64 };
const run = (f: ReturnType<typeof fakeFetch>, budget?: number, database: D1Database = strictDb, at: Date = NOW) =>
	runTick({ ...tickEnv, DB: database }, at, budget, { fetch: f.fetch, sleep: async () => {} });

async function addUser(id: number, currency: string, withToken = true) {
	const tokenEnc = withToken ? await encrypt(JSON.stringify({ key: `tok-${id}`, secret: `sec-${id}` }), TEST_KEY_B64, 'user-token') : null;
	await db
		.prepare('INSERT INTO users (id, username, currency, token_enc, created_at) VALUES (?, ?, ?, ?, ?)')
		.bind(id, `u${id}`, currency, tokenEnc, ago(30))
		.run();
}

// Discogs data is per user: every release, price, snapshot and backoff row belongs to the user holding it. The helpers
// below keep the old call shapes: `addRelease` registers what a release looks like, and `owns`/`wants` give the holder
// its own row; `price`, `snapshot` and `setBackoff` write the row of every current holder of that currency.
const releaseSpecs = new Map<number, string | null>();
async function addRelease(id: number, enrichedAt: string | null = null) {
	releaseSpecs.set(id, enrichedAt);
	await db.prepare('UPDATE releases SET enriched_at = ? WHERE id = ?').bind(enrichedAt, id).run();
}
const ownRelease = (userId: number, releaseId: number) =>
	db
		.prepare(
			`INSERT OR IGNORE INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text, enriched_at)
			 VALUES (?, ?, ?, 'Artist', 'Vinyl', 'Vinyl, LP', '[]', '[]', 'keep-me', ?)`
		)
		.bind(userId, releaseId, `Title ${releaseId}`, releaseSpecs.get(releaseId) ?? null)
		.run();

const owns = async (userId: number, releaseId: number) => {
	await ownRelease(userId, releaseId);
	await db
		.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (?, ?, ?, 1, ?)')
		.bind(userId, releaseId * 100 + userId, releaseId, ago(5))
		.run();
};
const wants = async (userId: number, releaseId: number) => {
	await ownRelease(userId, releaseId);
	await db.prepare('INSERT INTO wants (user_id, release_id, date_added) VALUES (?, ?, ?)').bind(userId, releaseId, ago(5)).run();
};
/** The users of `currency` that hold the release (collection or wantlist). */
const HOLDERS = `SELECT u.id AS uid FROM users u WHERE u.currency = ?2 AND (
	EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = u.id AND c.release_id = ?1)
	OR EXISTS (SELECT 1 FROM wants w WHERE w.user_id = u.id AND w.release_id = ?1))`;
const price = (releaseId: number, currency: string, checkedAt: string) =>
	db
		.prepare(`INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) SELECT uid, ?1, 1, 1, ?3 FROM (${HOLDERS})`)
		.bind(releaseId, currency, checkedAt)
		.run();
const snapshot = (releaseId: number, currency: string, day: string) =>
	db
		.prepare(`INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) SELECT uid, ?1, ?3, 1, 1 FROM (${HOLDERS})`)
		.bind(releaseId, currency, day)
		.run();

interface JobState {
	user_id: number;
	served_at: string;
	enrich_done: number;
	snap_day: string;
	unpriced_done: number;
	stale_day: string;
	auth_failed_at: string | null;
	retry_at: string | null;
	reset_at: string;
}
const jobState = (userId: number) => db.prepare('SELECT * FROM job_state WHERE user_id = ?').bind(userId).first<JobState>();
/** Puts every done flag back, so a test can look at one selection again in isolation. */
const resetFlags = () => db.prepare("UPDATE job_state SET enrich_done = 0, unpriced_done = 0, snap_day = '', stale_day = ''").run();
/** Every flag done: the want pass is not due until far in the future (snap_day is a look-again moment), the others are done for `day`. */
const NEVER = '9999-12-31T00:00:00.000Z';
const markAllDone = (day = TODAY) =>
	db
		.prepare(
			`INSERT INTO job_state (user_id, served_at, enrich_done, snap_day, unpriced_done, stale_day) SELECT id, '', 1, ?2, 1, ?1 FROM users WHERE true
			 ON CONFLICT(user_id) DO UPDATE SET enrich_done = 1, snap_day = ?2, unpriced_done = 1, stale_day = ?1`
		)
		.bind(day, NEVER)
		.run();
/** Bulk fixtures through recursive CTEs: `n` releases from `from`, owned (collection) or wanted by `userId`. */
async function bulk(userId: number, from: number, n: number, opts: { enrichedAt?: string | null; kind?: 'owns' | 'wants'; price?: string } = {}) {
	const ids = `WITH RECURSIVE s(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM s WHERE i < ${from + n - 1})`;
	await db
		.prepare(`${ids} INSERT OR IGNORE INTO releases (user_id, id, title, artist, format, format_text, genres, styles, enriched_at) SELECT ?2, i, 't', 'a', 'Vinyl', 'Vinyl', '[]', '[]', ?1 FROM s`)
		.bind(opts.enrichedAt ?? null, userId)
		.run();
	if ((opts.kind ?? 'owns') === 'owns') {
		await db
			.prepare(`${ids} INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) SELECT ?1, i * 100 + ?1, i, 1, 'x' FROM s`)
			.bind(userId)
			.run();
	} else {
		await db.prepare(`${ids} INSERT INTO wants (user_id, release_id, date_added) SELECT ?1, i, 'x' FROM s`).bind(userId).run();
	}
	if (opts.price) {
		await db
			.prepare(`${ids} INSERT OR IGNORE INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) SELECT ?1, i, 1, 1, ?2 FROM s`)
			.bind(userId, opts.price)
			.run();
	}
}

const count = async (sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<{ n: number }>())!.n;
const enrichedCount = () => count('SELECT COUNT(*) AS n FROM releases WHERE enriched_at IS NOT NULL');

beforeAll(() => migrate(db));
beforeEach(async () => {
	releaseSpecs.clear();
	await db.batch(
		['job_state', 'users', 'releases', 'release_prices', 'price_snapshots', 'collection_items', 'wants', 'fetch_backoff'].map((t) => db.prepare(`DELETE FROM ${t}`))
	);
});
afterEach(() => vi.restoreAllMocks());

describe('stop conditions', () => {
	it('50 pending with budget 40 enriches 40 and stops by budget', async () => {
		await addUser(1, 'BRL');
		for (let i = 1; i <= 50; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		const f = fakeFetch();
		expect(await run(f)).toEqual({ enriched: 40, priced: 40, stoppedBy: 'budget' });
		expect(f.calls).toHaveLength(40);
		expect(await enrichedCount()).toBe(40);
		expect(await count('SELECT COUNT(*) AS n FROM release_prices')).toBe(40);
	});

	it('nothing pending answers empty without calling Discogs', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(1));
		await owns(1, 1);
		await price(1, 'BRL', ago(1));
		const f = fakeFetch();
		expect(await run(f)).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(f.calls).toHaveLength(0);
	});

	it('a remaining count below 5 on the 2nd response stops after 2 calls', async () => {
		await addUser(1, 'BRL');
		for (let i = 1; i <= 10; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		const f = fakeFetch((_c, n) => (n === 2 ? { remaining: 3 } : undefined));
		const r = await run(f);
		expect(r).toEqual({ enriched: 2, priced: 2, stoppedBy: 'rate' });
		expect(f.calls).toHaveLength(2);
		expect(await enrichedCount()).toBe(2); // the work of the call that carried the header is kept
	});

	it('a 429 stops the whole tick', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		for (let i = 1; i <= 6; i++) {
			await addRelease(i);
			await owns(i % 2 ? 1 : 2, i);
		}
		const f = fakeFetch((_c, n) => (n >= 3 ? { status: 429 } : undefined));
		const r = await run(f);
		expect(r.stoppedBy).toBe('rate');
		expect(r.enriched).toBe(2);
		expect(await enrichedCount()).toBe(2);
	});
});

describe('per-item failures', () => {
	it('a 404 marks the release enriched without a price and does not block the queue', async () => {
		await addUser(1, 'BRL');
		for (let i = 1; i <= 4; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		const f = fakeFetch((c) => (c.id === 2 ? { status: 404 } : undefined));
		const r = await run(f);
		expect(r.stoppedBy).toBe('empty');
		expect(f.calls).toHaveLength(4);
		expect(await enrichedCount()).toBe(4);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE id = 2 AND country IS NULL')).toBe(1);
		expect(await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE release_id = 2').first()).toEqual({ lowest_price: null, num_for_sale: 0 }); // "no market data", so no further call is spent on it
		expect(await run(fakeFetch())).toMatchObject({ stoppedBy: 'empty' }); // not retried
	});

	it('a 404 on a wanted release records an empty snapshot so it is not retried every minute', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		const f = fakeFetch(() => ({ status: 404 }));
		await run(f);
		expect(f.calls).toHaveLength(1);
		const again = fakeFetch();
		expect(await run(again)).toMatchObject({ stoppedBy: 'empty' });
		expect(again.calls).toHaveLength(0);
	});

	it('a 5xx and a network error skip the item (still pending), spend budget and continue', async () => {
		await addUser(1, 'BRL');
		for (let i = 1; i <= 4; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		const f = fakeFetch((c) => (c.id === 1 ? { status: 503 } : c.id === 2 ? { throws: true } : undefined));
		const r = await run(f);
		expect(r.enriched).toBe(2);
		expect(await enrichedCount()).toBe(2);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE id IN (1, 2) AND enriched_at IS NULL')).toBe(2);
	});

	it('a release without a country still gets enriched_at, with country left null', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await run(fakeFetch(() => ({ body: { lowest_price: 5, num_for_sale: 1 } })));
		const row = await db.prepare('SELECT country, enriched_at FROM releases WHERE id = 1').first();
		expect(row).toEqual({ country: null, enriched_at: NOW.toISOString() });
	});

	it('a missing lowest_price is stored as null with the num_for_sale count', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await run(fakeFetch(() => ({ body: { country: 'UK', num_for_sale: 0 } })));
		expect(await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE release_id = 1').first()).toEqual({
			lowest_price: null,
			num_for_sale: 0
		});
	});

	it('writes country and enriched_at only: other release fields, search_text included, stay', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await run(fakeFetch());
		expect(await db.prepare('SELECT title, artist, search_text, country FROM releases WHERE id = 1').first()).toEqual({
			title: 'Title 1',
			artist: 'Artist',
			search_text: 'keep-me',
			country: 'Brazil'
		});
	});
});

describe('priorities', () => {
	it('enrichment first, then wants without a snapshot today, then stale collection prices', async () => {
		await addUser(1, 'BRL');
		await addRelease(30, ago(2)); // P3: collection, stale price
		await owns(1, 30);
		await price(30, 'BRL', ago(10));
		await addRelease(20, ago(2)); // P2: wanted, no snapshot today
		await wants(1, 20);
		await snapshot(20, 'BRL', '2026-11-13');
		await addRelease(10); // P1: pending
		await owns(1, 10);
		await addRelease(31, ago(2)); // collection with a fresh price: not fetched
		await owns(1, 31);
		await price(31, 'BRL', ago(6));
		const f = fakeFetch();
		const r = await run(f);
		expect(f.calls.map((c) => c.id)).toEqual([10, 20, 30]);
		expect(r).toEqual({ enriched: 1, priced: 3, stoppedBy: 'empty' });
		expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 20 AND day = ?', TODAY)).toBe(1);
		expect(await count('SELECT COUNT(*) AS n FROM release_prices WHERE release_id = 30 AND checked_at = ?', NOW.toISOString())).toBe(1);
	});

	it('stale collection prices go oldest first, and a missing price counts as the oldest', async () => {
		await addUser(1, 'BRL');
		for (const [id, age] of [[1, 9], [2, 20], [3, 12]] as const) {
			await addRelease(id, ago(30));
			await owns(1, id);
			await price(id, 'BRL', ago(age));
		}
		await addRelease(4, ago(30));
		await owns(1, 4); // never priced
		const f = fakeFetch();
		await run(f);
		expect(f.calls.map((c) => c.id)).toEqual([4, 2, 3, 1]);
	});

	it('a want whose price was checked 1 h ago is not fetched again', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await price(1, 'BRL', new Date(NOW.getTime() - 3_600_000).toISOString());
		const f = fakeFetch();
		expect(await run(f)).toMatchObject({ stoppedBy: 'empty' });
		expect(f.calls).toHaveLength(0);
	});

	it('the snapshot stores lowest_price and num_for_sale and upserts release_prices', async () => {
		await addUser(1, 'BRL');
		await addRelease(7, ago(2));
		await wants(1, 7);
		await price(7, 'BRL', ago(1));
		await run(fakeFetch(() => ({ body: { lowest_price: 12.5, num_for_sale: 4 } })));
		expect(await db.prepare('SELECT day, lowest_price, num_for_sale FROM price_snapshots WHERE release_id = 7').first()).toEqual({
			day: TODAY,
			lowest_price: 12.5,
			num_for_sale: 4
		});
		expect(await db.prepare('SELECT lowest_price, num_for_sale, checked_at FROM release_prices WHERE release_id = 7').first()).toEqual({
			lowest_price: 12.5,
			num_for_sale: 4,
			checked_at: NOW.toISOString()
		});
	});

	it("enriching a wanted release also writes today's snapshot, so it is not fetched twice", async () => {
		await addUser(1, 'BRL');
		await addRelease(5);
		await wants(1, 5);
		const f = fakeFetch();
		expect(await run(f)).toEqual({ enriched: 1, priced: 1, stoppedBy: 'empty' });
		expect(f.calls).toHaveLength(1);
		expect(await count("SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 5 AND day = ?", TODAY)).toBe(1);
		expect(await run(fakeFetch())).toMatchObject({ stoppedBy: 'empty' });
	});

	it('a release both wanted and in the collection is fetched once per tick', async () => {
		await addUser(1, 'BRL');
		await addRelease(5, ago(2));
		await wants(1, 5);
		await owns(1, 5); // no release_prices row: also a stale-collection candidate
		const f = fakeFetch();
		await run(f);
		expect(f.calls).toHaveLength(1);
	});
});

describe('users and currencies', () => {
	it('never uses a user without a token; releases only they hold are not fetched', async () => {
		await addUser(1, 'BRL', false);
		await addUser(2, 'BRL');
		await addRelease(1);
		await owns(1, 1); // only the tokenless user holds it
		await addRelease(2);
		await owns(1, 2);
		await owns(2, 2);
		const f = fakeFetch();
		const r = await run(f);
		expect(f.calls.map((c) => [c.id, c.token])).toEqual([[2, 'tok-2']]);
		expect(r.enriched).toBe(1);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE id = 1 AND enriched_at IS NULL')).toBe(1);
	});

	it("each user's items are fetched with that user's own token and currency", async () => {
		await addUser(3, 'EUR');
		await addUser(2, 'BRL');
		await addRelease(1);
		await owns(3, 1);
		await wants(2, 1);
		const f = fakeFetch();
		await run(f);
		expect(f.calls).toMatchObject([
			{ id: 1, token: 'tok-2', currency: 'BRL' },
			{ id: 1, token: 'tok-3', currency: 'EUR' }
		]);
	});

	it("two currencies wanting the same release get one snapshot each, fetched with that user's token", async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		await addRelease(9, ago(2));
		await wants(1, 9);
		await wants(2, 9);
		const f = fakeFetch((c) => ({ body: { lowest_price: c.currency === 'EUR' ? 20 : 100, num_for_sale: 2 } }));
		const r = await run(f);
		expect(r).toEqual({ enriched: 0, priced: 2, stoppedBy: 'empty' });
		expect(f.calls.map((c) => [c.token, c.currency]).sort()).toEqual([
			['tok-1', 'BRL'],
			['tok-2', 'EUR']
		]);
		const snaps = await db.prepare('SELECT user_id, lowest_price FROM price_snapshots WHERE release_id = 9 ORDER BY user_id').all();
		expect(snaps.results).toEqual([
			{ user_id: 1, lowest_price: 100 },
			{ user_id: 2, lowest_price: 20 }
		]);
		const prices = await db.prepare('SELECT user_id, lowest_price FROM release_prices WHERE release_id = 9 ORDER BY user_id').all();
		expect(prices.results).toEqual(snaps.results);
	});

	it('a 401 for one user skips that user for the rest of the tick while others continue; the user is untouched', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		for (let i = 1; i <= 4; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		for (let i = 11; i <= 14; i++) {
			await addRelease(i);
			await owns(2, i);
		}
		const f = fakeFetch((c) => (c.token === 'tok-1' ? { status: 401 } : undefined));
		const r = await run(f);
		expect(f.calls.filter((c) => c.token === 'tok-1')).toHaveLength(1);
		expect(f.calls.filter((c) => c.token === 'tok-2')).toHaveLength(4);
		expect(r.enriched).toBe(4);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE id <= 4 AND enriched_at IS NULL')).toBe(4);
		expect(await count('SELECT COUNT(*) AS n FROM users WHERE id = 1 AND token_enc IS NOT NULL')).toBe(1);
	});

	it('after a 401, releases the dead user shares with a healthy one are fetched with the healthy one', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		await addRelease(1);
		await owns(1, 1);
		await owns(2, 1);
		const f = fakeFetch((c) => (c.token === 'tok-1' ? { status: 401 } : undefined));
		const r = await run(f);
		expect(f.calls.map((c) => c.token)).toEqual(['tok-1', 'tok-2']);
		expect(r.enriched).toBe(1);
	});

	it('a token that cannot be decrypted is treated like a 401 for that user', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		await db.prepare("UPDATE users SET token_enc = 'garbage' WHERE id = 1").run();
		await addRelease(1);
		await owns(1, 1);
		await addRelease(2);
		await owns(2, 2);
		const f = fakeFetch();
		const r = await run(f);
		expect(f.calls.map((c) => c.token)).toEqual(['tok-2']);
		expect(r.enriched).toBe(1);
	});
});

describe('fairness', () => {
	it('a huge backlog does not starve a small one in the same tick', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		const big: number[] = [];
		for (let i = 1; i <= 200; i++) big.push(i);
		await db.batch(
			big.map((i) =>
				db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles) VALUES (1, ?, 't', 'a', 'Vinyl', 'Vinyl', '[]', '[]')").bind(i)
			)
		);
		await db.batch(
			big.map((i) => db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (1, ?, ?, 1, 'x')").bind(i, i))
		);
		for (let i = 1001; i <= 1010; i++) {
			await addRelease(i);
			await owns(2, i);
		}
		const f = fakeFetch();
		const r = await run(f, 20);
		expect(r.stoppedBy).toBe('budget');
		expect(f.calls.filter((c) => c.token === 'tok-2')).toHaveLength(10);
		expect(f.calls.filter((c) => c.token === 'tok-1')).toHaveLength(10);
	});

	it('the same holds for the daily want snapshots', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		for (let i = 1; i <= 60; i++) {
			await addRelease(i, ago(1));
			await wants(1, i);
		}
		for (let i = 1001; i <= 1003; i++) {
			await addRelease(i, ago(1));
			await wants(2, i);
		}
		const f = fakeFetch();
		await run(f, 10);
		expect(f.calls.filter((c) => c.token === 'tok-2')).toHaveLength(3);
	});
});

/** A D1 stand-in that counts prepared statements and the largest bind list, delegating to the real one. */
function counting() {
	/** prepares: prepared statements; trips: D1 round trips (a call outside a batch, or one whole db.batch()); the 50-query Workers limit counts trips. */
	const stats = { prepares: 0, trips: 0, maxBinds: 0, sqls: [] as string[] };
	const raw = new WeakMap<object, D1PreparedStatement>();
	const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
		const proxy = new Proxy(stmt, {
			get(t, p) {
				const m = Reflect.get(t, p, t);
				if (p === 'all' || p === 'first' || p === 'run' || p === 'raw') {
					return (...a: unknown[]) => {
						stats.trips++;
						return (m as (...x: unknown[]) => unknown).apply(t, a);
					};
				}
				if (p === 'bind') {
					return (...args: unknown[]) => {
						stats.maxBinds = Math.max(stats.maxBinds, args.length);
						return wrap(t.bind(...args));
					};
				}
				return typeof m === 'function' ? m.bind(t) : m;
			}
		});
		raw.set(proxy, stmt);
		return proxy;
	};
	const wrapped = new Proxy(db, {
		get(target, prop) {
			const v = Reflect.get(target, prop, target);
			if (prop === 'batch') {
				return (...a: Parameters<D1Database['batch']>) => {
					stats.trips++;
					return target.batch(a[0].map((x) => raw.get(x) ?? x));
				};
			}
			if (prop === 'prepare') {
				return (sql: string) => {
					stats.prepares++;
					stats.sqls.push(sql);
					return wrap(target.prepare(sql));
				};
			}
			return typeof v === 'function' ? v.bind(target) : v;
		}
	});
	return { stats, db: wrapped };
}

describe('budget and logging', () => {
	it('uses at most 50 D1 statements at budget 40, each binding at most 100 parameters', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		for (let i = 1; i <= 60; i++) {
			await addRelease(i);
			await (i % 2 ? owns(1, i) : owns(2, i));
			if (i % 3 === 0) await wants(i % 2 ? 1 : 2, i);
		}
		const c = counting();
		const r = await run(fakeFetch(), 40, c.db);
		expect(r.enriched).toBe(40);
		expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
	});

	it('logs nothing but a fixed prefix with counts and codes, never tokens or ids', async () => {
		const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		for (let i = 1; i <= 3; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		for (let i = 11; i <= 13; i++) {
			await addRelease(i);
			await owns(2, i);
		}
		const f = fakeFetch((c) => (c.token === 'tok-1' ? { status: 401 } : c.id === 12 ? { status: 503 } : c.id === 13 ? { throws: true } : undefined));
		await run(f);
		const lines = spies.flatMap((s) => s.mock.calls.map((a) => a.join(' ')));
		expect(lines.length).toBeGreaterThan(0);
		for (const l of lines) {
			expect(l).toMatch(/^\[disclens:tick\] [a-z0-9_=:, -]+$/);
			expect(l).not.toMatch(/tok|sec-|garbage|oauth|api\.discogs/);
		}
	});

	it('never throws, even when D1 fails', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const fail = () => {
			throw new Error('d1 down secret');
		};
		const broken = { prepare: fail, batch: fail } as unknown as D1Database;
		await expect(run(fakeFetch(), 40, broken)).resolves.toMatchObject({ stoppedBy: 'empty' });
	});
});

describe('mock mode', () => {
	it('answers any release of the fixture library deterministically, without a fake fetch', async () => {
		await addUser(1, 'BRL');
		for (const id of [500001, 600002, 1002]) {
			await addRelease(id);
			await owns(1, id);
		}
		await addRelease(999999999); // not a fixture and outside the generated range: 404, still marked
		await owns(1, 999999999);
		const mockEnv = { ...tickEnv, DISCOGS_MOCK: '1', ALLOW_MOCK: '1' };
		const r = await runTick(mockEnv, NOW);
		expect(r).toEqual({ enriched: 4, priced: 3, stoppedBy: 'empty' });
		const rows = await db.prepare('SELECT release_id, lowest_price, num_for_sale FROM release_prices ORDER BY release_id').all();
		expect(rows.results.map((x: any) => x.release_id)).toEqual([1002, 500001, 600002, 999999999]); // the 404 leaves an empty row
		const generated = await db.prepare('SELECT country FROM releases WHERE id = 500001').first<{ country: string }>();
		expect(generated!.country).toBeTruthy();
		const fixture = await db.prepare('SELECT country FROM releases WHERE id = 1002').first<{ country: string }>();
		expect(fixture!.country).toBe('UK');
		// the same ids answer the same numbers on a second run
		await db.prepare('DELETE FROM release_prices').run();
		await db.prepare('UPDATE releases SET enriched_at = NULL WHERE id = 500001').run();
		await db.prepare('DELETE FROM job_state').run(); // the first tick found nothing left; a sync would reset the flags
		await runTick(mockEnv, NOW);
		const again = await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE release_id = 500001').first();
		const first = rows.results.find((x: any) => x.release_id === 500001);
		expect(again).toEqual({ lowest_price: (first as any).lowest_price, num_for_sale: (first as any).num_for_sale });
	});
});

const at = (iso: string) => new Date(iso);
/** Rows written for one user whether or not it holds the release (pruning does not look at holdings). */
const rawSnapshot = (userId: number, releaseId: number, day: string) =>
	db.prepare('INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (?, ?, ?, 1, 1)').bind(userId, releaseId, day).run();
const rawBackoff = (userId: number, releaseId: number, failCount: number, retryAfter: string) =>
	db.prepare('INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) VALUES (?, ?, ?, ?)').bind(userId, releaseId, failCount, retryAfter).run();
/** The backoff row of a release for the first user of `currency` that holds it. */
const backoff = (releaseId: number, currency = 'BRL') =>
	db
		.prepare(`SELECT fail_count, retry_after FROM fetch_backoff WHERE release_id = ?1 AND user_id IN (SELECT id FROM users WHERE currency = ?2) ORDER BY user_id`)
		.bind(releaseId, currency)
		.first<{ fail_count: number; retry_after: string }>();
const setBackoff = (releaseId: number, failCount: number, retryAfter: string, currency = 'BRL') =>
	db
		.prepare(`INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) SELECT uid, ?1, ?3, ?4 FROM (${HOLDERS})`)
		.bind(releaseId, currency, failCount, retryAfter)
		.run();

describe('backoff for failing fetches', () => {
	it.each([
		['a 503', () => ({ status: 503 })],
		['a network error', () => ({ throws: true })]
	])('%s is fetched once, then not again until retry_after, and the delay doubles up to 24 hours', async (_n, reply) => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const f = fakeFetch(reply);
		await run(f, 40, db, at('2026-11-14T12:00:00.000Z'));
		expect(f.calls).toHaveLength(1);
		expect(await backoff(1)).toEqual({ fail_count: 1, retry_after: '2026-11-14T13:00:00.000Z' });
		await run(f, 40, db, at('2026-11-14T12:30:00.000Z'));
		expect(f.calls).toHaveLength(1); // still backed off
		await run(f, 40, db, at('2026-11-14T13:00:00.000Z'));
		expect(f.calls).toHaveLength(2);
		expect(await backoff(1)).toEqual({ fail_count: 2, retry_after: '2026-11-14T15:00:00.000Z' });
		await run(f, 40, db, at('2026-11-14T14:30:00.000Z'));
		expect(f.calls).toHaveLength(2);
		await run(f, 40, db, at('2026-11-14T15:00:00.000Z'));
		expect(await backoff(1)).toEqual({ fail_count: 3, retry_after: '2026-11-14T19:00:00.000Z' }); // +4 h
		expect((await jobState(1))!.retry_at).toBe('2026-11-14T19:00:00.000Z'); // the pair's retry_after
		await db.prepare('UPDATE fetch_backoff SET fail_count = 9, retry_after = ? WHERE release_id = 1').bind('2026-11-15T00:00:00.000Z').run();
		await db.prepare('UPDATE job_state SET retry_at = ?').bind('2026-11-15T00:00:00.000Z').run();
		await run(f, 40, db, at('2026-11-15T00:00:00.000Z'));
		expect(await backoff(1)).toEqual({ fail_count: 10, retry_after: '2026-11-16T00:00:00.000Z' }); // capped at 24 h
		await db.prepare('UPDATE fetch_backoff SET fail_count = 1000 WHERE release_id = 1').run();
		await db.prepare('UPDATE job_state SET retry_at = ?').bind('2026-11-16T00:00:00.000Z').run();
		await run(f, 40, db, at('2026-11-16T00:00:00.000Z'));
		expect((await backoff(1))!.retry_after).toBe('2026-11-17T00:00:00.000Z');
		expect(await enrichedCount()).toBe(0); // never marked: it may still succeed later
	});

	it('a backed-off item no longer sits at the front: the others of the same user are processed', async () => {
		await addUser(1, 'BRL');
		for (let i = 1; i <= 3; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		await setBackoff(1, 1, '2026-11-14T13:00:00.000Z');
		const f = fakeFetch();
		const r = await run(f);
		expect(f.calls.map((c) => c.id)).toEqual([2, 3]);
		expect(r.enriched).toBe(2);
	});

	it('is per pair: another currency of the same release is not held back', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await wants(2, 1);
		await setBackoff(1, 1, '2026-11-14T13:00:00.000Z', 'BRL');
		const f = fakeFetch();
		await run(f);
		expect(f.calls.map((c) => [c.token, c.currency])).toEqual([['tok-2', 'EUR']]);
	});

	it('backoff applies to wants (priority 2) and to collection prices (priorities 3 and 4) too', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await addRelease(2, ago(2));
		await owns(1, 2);
		await price(2, 'BRL', ago(10));
		await addRelease(3, ago(2));
		await owns(1, 3); // never priced
		await setBackoff(1, 1, '2026-11-14T13:00:00.000Z');
		await setBackoff(2, 1, '2026-11-14T13:00:00.000Z');
		await setBackoff(3, 1, '2026-11-14T13:00:00.000Z');
		const f = fakeFetch();
		expect(await run(f)).toMatchObject({ stoppedBy: 'empty' });
		expect(f.calls).toHaveLength(0);
	});

	it("a success clears the pair's backoff row", async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await setBackoff(1, 3, '2026-11-14T11:00:00.000Z'); // due
		await run(fakeFetch());
		expect(await backoff(1)).toBeNull();
	});

	it.each([404, 410])('a %i settles the release: marked enriched, empty price row, no backoff, no retry', async (status) => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const f = fakeFetch(() => ({ status }));
		expect(await run(f)).toEqual({ enriched: 1, priced: 0, stoppedBy: 'empty' });
		expect(await enrichedCount()).toBe(1);
		expect(await backoff(1)).toBeNull();
		expect(await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE release_id = 1').first()).toEqual({
			lowest_price: null,
			num_for_sale: 0
		});
		await resetFlags();
		await run(f, 40, db, at('2026-11-14T12:10:00.000Z'));
		expect(f.calls).toHaveLength(1);
	});

	it("a 404 on a pending wanted release also writes today's empty snapshot", async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await wants(1, 1);
		const f = fakeFetch(() => ({ status: 404 }));
		await run(f);
		expect(await db.prepare('SELECT day, lowest_price, num_for_sale FROM price_snapshots WHERE release_id = 1').first()).toEqual({
			day: TODAY,
			lowest_price: null,
			num_for_sale: 0
		});
		await resetFlags();
		await run(f, 40, db, at('2026-11-14T12:10:00.000Z'));
		expect(f.calls).toHaveLength(1);
	});

	it('a 404 on a stale collection price replaces it with an empty row and is not fetched again', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(30));
		await owns(1, 1);
		await price(1, 'BRL', ago(10));
		const f = fakeFetch(() => ({ status: 404 }));
		await run(f);
		expect(await db.prepare('SELECT lowest_price, num_for_sale, checked_at FROM release_prices WHERE release_id = 1').first()).toEqual({
			lowest_price: null,
			num_for_sale: 0,
			checked_at: NOW.toISOString()
		});
		await resetFlags();
		await run(f, 40, db, at('2026-11-14T12:10:00.000Z'));
		expect(f.calls).toHaveLength(1);
	});

	it('a 200 whose id is not the requested one keeps the stored price, counts as a failure and backs off', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await owns(1, 1);
		await price(1, 'BRL', ago(10));
		const f = fakeFetch(() => ({ body: { id: 999999, country: 'UK', lowest_price: 5, num_for_sale: 2 } }));
		const r = await run(f);
		expect(r).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(await db.prepare('SELECT lowest_price, num_for_sale, checked_at FROM release_prices WHERE release_id = 1').first()).toEqual({
			lowest_price: 1,
			num_for_sale: 1,
			checked_at: ago(10)
		});
		expect(await backoff(1)).toEqual({ fail_count: 1, retry_after: '2026-11-14T13:00:00.000Z' });
	});

	it('40 failing items use few statements', async () => {
		await addUser(1, 'BRL');
		for (let i = 1; i <= 40; i++) {
			await addRelease(i);
			await owns(1, i);
		}
		const c = counting();
		await run(fakeFetch(() => ({ status: 500 })), 40, c.db);
		expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
		expect(await count('SELECT COUNT(*) AS n FROM fetch_backoff')).toBe(40);
	});
});

describe('read cost', () => {
	it('a non-slow tick with no pending user issues exactly one statement and no call, whatever the number of users', async () => {
		for (let u = 1; u <= 30; u++) await addUser(u, 'BRL');
		await markAllDone();
		const c = counting();
		const f = fakeFetch();
		expect(await run(f, 40, c.db, at('2026-11-14T12:07:00.000Z'))).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(c.stats.prepares).toBe(1);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
		expect(f.calls).toHaveLength(0);
	});

	it('a slow tick with no pending user makes two D1 round trips (pick, then one prune batch)', async () => {
		for (let u = 1; u <= 30; u++) await addUser(u, 'BRL');
		await markAllDone();
		const c = counting();
		expect(await run(fakeFetch(), 40, c.db, at('2026-11-14T12:10:00.000Z'))).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(c.stats.trips).toBe(2);
		expect(c.stats.prepares).toBeLessThanOrEqual(4);
	});

	it('a user whose holdings are all enriched is scanned once: the next non-slow tick issues no per-user query for them', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await owns(1, 1);
		const first = counting();
		await run(fakeFetch(), 40, first.db, at('2026-11-14T12:01:00.000Z'));
		expect(first.stats.prepares).toBeGreaterThan(1);
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, snap_day: '' });
		const second = counting();
		const f = fakeFetch();
		await run(f, 40, second.db, at('2026-11-14T12:02:00.000Z'));
		expect(second.stats.prepares).toBe(1);
		expect(f.calls).toHaveLength(0);
	});

	it('priorities 2 to 4 are skipped off the 10-minute mark and run on it', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await addRelease(2, ago(2));
		await owns(1, 2);
		await price(2, 'BRL', ago(10));
		const f = fakeFetch();
		await run(f, 40, db, at('2026-11-14T12:09:00.000Z'));
		expect(f.calls).toHaveLength(0);
		await run(f, 40, db, at('2026-11-14T12:10:00.000Z'));
		expect(f.calls.map((x) => x.id).sort()).toEqual([1, 2]);
	});

	it('priority 1 still runs every minute', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const f = fakeFetch();
		await run(f, 40, db, at('2026-11-14T12:03:00.000Z'));
		expect(f.calls).toHaveLength(1);
	});
});

describe('UTC day boundary', () => {
	it('a tick at 23:50Z writes day D; the price is fresh at 00:00Z, and the first refresh after 5 h writes day D+1', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		const f = fakeFetch();
		await run(f, 40, db, at('2026-11-14T23:50:00.000Z'));
		await run(f, 40, db, at('2026-11-14T23:50:00.000Z'));
		expect(f.calls).toHaveLength(1); // same day: not again
		await run(f, 40, db, at('2026-11-15T00:00:00.000Z'));
		expect(f.calls).toHaveLength(1); // 10 minutes old: fresh
		await run(f, 40, db, at('2026-11-15T05:00:00.000Z')); // 5 h 10 m old: due
		expect(f.calls).toHaveLength(2);
		const { results } = await db.prepare('SELECT day FROM price_snapshots WHERE release_id = 1 ORDER BY day').all();
		expect(results).toEqual([{ day: '2026-11-14' }, { day: '2026-11-15' }]);
	});
});

describe('a failing final write', () => {
	it('returns zero counts, logs write_failed and never throws', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const broken = new Proxy(db, {
			get(target, prop) {
				if (prop === 'batch') return () => Promise.reject(new Error('d1 down secret'));
				const v = Reflect.get(target, prop, target);
				return typeof v === 'function' ? v.bind(target) : v;
			}
		});
		const r = await run(fakeFetch(), 40, broken);
		expect(r).toMatchObject({ enriched: 0, priced: 0 });
		expect(spy.mock.calls.map((a) => a.join(' '))).toContain('[disclens:tick] write_failed');
		expect(await enrichedCount()).toBe(0);
	});
});

describe('failures that are not 404 or 410 back off', () => {
	it.each([403, 400, 422])('a %i backs the pair off, never overwrites a stored price and does not mark the release', async (status) => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await owns(1, 1);
		await price(1, 'BRL', ago(10));
		const f = fakeFetch(() => ({ status }));
		const r = await run(f);
		expect(r).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(await db.prepare('SELECT lowest_price, num_for_sale, checked_at FROM release_prices WHERE release_id = 1').first()).toEqual({
			lowest_price: 1,
			num_for_sale: 1,
			checked_at: ago(10)
		});
		expect(await backoff(1)).toEqual({ fail_count: 1, retry_after: '2026-11-14T13:00:00.000Z' });
	});

	it('a 403 on a pending release leaves it pending (retried after the backoff)', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const f = fakeFetch(() => ({ status: 403 }));
		await run(f);
		expect(await enrichedCount()).toBe(0);
		await resetFlags();
		await run(f, 40, strictDb, at('2026-11-14T12:30:00.000Z'));
		expect(f.calls).toHaveLength(1);
		await resetFlags();
		await run(f, 40, strictDb, at('2026-11-14T13:00:00.000Z'));
		expect(f.calls).toHaveLength(2);
	});
});

describe('response validity', () => {
	it('a valid body without price fields means "none for sale": null price, 0 for sale, country kept, enriched', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await run(fakeFetch(() => ({ body: { country: 'UK' } })));
		expect(await db.prepare('SELECT country, enriched_at FROM releases WHERE id = 1').first()).toEqual({ country: 'UK', enriched_at: NOW.toISOString() });
		expect(await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE release_id = 1').first()).toEqual({
			lowest_price: null,
			num_for_sale: 0
		});
		expect(await backoff(1)).toBeNull();
	});

	it.each([
		['a different id', { id: 77, country: 'UK', lowest_price: 5, num_for_sale: 1 }],
		['a string id', { id: '1', country: 'UK', lowest_price: 5, num_for_sale: 1 }],
		['no id', { country: 'UK', lowest_price: 5, num_for_sale: 1 }]
	])('a body with %s writes nothing and backs off', async (_n, body) => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const f = fakeFetch(() => ({ body }));
		const raw = f.fetch;
		const noIdMerge = (async (input: string | URL | Request, init?: RequestInit) => {
			const res = await raw(input, init);
			const parsed = (await res.json()) as Record<string, unknown>;
			const fixed: Record<string, unknown> = { ...parsed, ...(body as Record<string, unknown>) };
			if (!("id" in body)) delete fixed.id;
			return new Response(JSON.stringify(fixed), { status: 200, headers: res.headers });
		}) as typeof fetch;
		const r = await runTick({ ...tickEnv, DB: strictDb }, NOW, 40, { fetch: noIdMerge, sleep: async () => {} });
		expect(r).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(await count('SELECT COUNT(*) AS n FROM release_prices')).toBe(0);
		expect(await enrichedCount()).toBe(0);
		expect(await backoff(1)).toMatchObject({ fail_count: 1 });
	});
});

/** Users `from` .. `from + n - 1`, alternating BRL and EUR. */
async function manyUsers(from: number, n: number) {
	for (let u = from; u < from + n; u++) await addUser(u, u % 2 ? 'BRL' : 'EUR');
}
const calledBy = (f: ReturnType<typeof fakeFetch>, user: number) => f.calls.filter((c) => c.token === `tok-${user}`).length;

describe('bounds of a tick', () => {
	it('worst case (6 users, slow tick, all four priorities each) stays within 50 statements and 100 parameters', async () => {
		await manyUsers(1, 6);
		for (let u = 1; u <= 6; u++) {
			const base = u * 10;
			await addRelease(base + 1); // P1
			await owns(u, base + 1);
			await addRelease(base + 2, ago(2)); // P2
			await wants(u, base + 2);
			await addRelease(base + 3, ago(2)); // P3
			await owns(u, base + 3);
			await addRelease(base + 4, ago(2)); // P4
			await owns(u, base + 4);
			await price(base + 4, u % 2 ? 'BRL' : 'EUR', ago(10));
		}
		const c = counting();
		const f = fakeFetch();
		const r = await run(f, 40, c.db);
		expect(f.calls).toHaveLength(24);
		expect(r).toEqual({ enriched: 6, priced: 24, stoppedBy: 'empty' });
		expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
	});

	it('30 token users with work in every priority: no statement binds more than 100 parameters, all are served over a few ticks', async () => {
		await manyUsers(1, 30);
		for (let u = 1; u <= 30; u++) {
			const base = u * 10;
			await addRelease(base + 1);
			await owns(u, base + 1);
			await addRelease(base + 2, ago(2));
			await wants(u, base + 2);
			await addRelease(base + 3, ago(2));
			await owns(u, base + 3);
			await addRelease(base + 4, ago(2));
			await owns(u, base + 4);
			await price(base + 4, u % 2 ? 'BRL' : 'EUR', ago(10));
		}
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const c = counting();
		const f = fakeFetch();
		let enriched = 0;
		for (let t = 0; t < 5; t++) {
			const r = await run(f, 200, c.db, at(`2026-11-14T12:${String(t * 10).padStart(2, '0')}:00.000Z`));
			enriched += r.enriched;
			expect(r.stoppedBy).toBe('empty');
		}
		expect(errors).not.toHaveBeenCalled();
		expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
		expect(enriched).toBe(30);
		expect(f.calls).toHaveLength(120);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE enriched_at IS NULL')).toBe(0);
		expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE day = ?', TODAY)).toBe(30);
		expect(await count("SELECT COUNT(*) AS n FROM job_state WHERE served_at <> ''")).toBe(30);
	});

	it('the budget is shared equally: floor(budget / users) each, the remainder to the first users', async () => {
		await manyUsers(1, 6);
		for (let u = 1; u <= 6; u++) await bulk(u, u * 1000, 50);
		const f = fakeFetch();
		await run(f, 40);
		expect([1, 2, 3, 4, 5, 6].map((u) => calledBy(f, u))).toEqual([7, 7, 7, 7, 6, 6]);
	});

	it('a share a user does not use goes back to a pool the users after it may spend', async () => {
		await manyUsers(1, 2);
		await bulk(1, 1000, 3);
		await bulk(2, 2000, 100);
		const f = fakeFetch();
		const r = await run(f, 40);
		expect([calledBy(f, 1), calledBy(f, 2)]).toEqual([3, 37]);
		expect(r.stoppedBy).toBe('budget');
	});
});

describe('fairness between users with very different backlogs', () => {
	it('priority 1: 5000 pending releases for one user and 10 for each of five others, all six progress in the first tick', async () => {
		await manyUsers(1, 6);
		await bulk(1, 100000, 5000);
		for (let u = 2; u <= 6; u++) await bulk(u, u * 1000, 10);
		const c = counting();
		const f = fakeFetch();
		const r = await run(f, 40, c.db);
		expect(r.stoppedBy).toBe('budget');
		for (let u = 1; u <= 6; u++) expect(calledBy(f, u)).toBeGreaterThanOrEqual(6);
		expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
	});

	it('priority 2: 5000 wants for one user and 10 for each of five others, on a slow tick', async () => {
		await manyUsers(1, 6);
		await bulk(1, 100000, 5000, { enrichedAt: ago(2), kind: 'wants' });
		for (let u = 2; u <= 6; u++) await bulk(u, u * 1000, 10, { enrichedAt: ago(2), kind: 'wants' });
		const f = fakeFetch();
		await run(f, 40);
		for (let u = 1; u <= 6; u++) expect(calledBy(f, u)).toBeGreaterThanOrEqual(6);
	});

	it('priority 3: 5000 never-priced collection releases for one user and 10 for each of five others (priority 1 empty)', async () => {
		await manyUsers(1, 6);
		await bulk(1, 100000, 5000, { enrichedAt: ago(2) });
		for (let u = 2; u <= 6; u++) await bulk(u, u * 1000, 10, { enrichedAt: ago(2) });
		const c = counting();
		const f = fakeFetch();
		await run(f, 40, c.db);
		for (let u = 1; u <= 6; u++) expect(calledBy(f, u)).toBeGreaterThanOrEqual(6);
		expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
	});

	it('priority 4: 5000 stale prices for one user and 10 for each of five others (priorities 1 to 3 empty)', async () => {
		await manyUsers(1, 6);
		await bulk(1, 100000, 5000, { enrichedAt: ago(30), price: ago(10) });
		for (let u = 2; u <= 6; u++) await bulk(u, u * 1000, 10, { enrichedAt: ago(30), price: ago(10) });
		const c = counting();
		const f = fakeFetch();
		await run(f, 40, c.db);
		for (let u = 1; u <= 6; u++) expect(calledBy(f, u)).toBeGreaterThanOrEqual(6);
		expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
	});

	it('round-robin: with 20 users having pending work, every user is served within 4 ticks (6 per tick)', async () => {
		await manyUsers(1, 20);
		for (let u = 1; u <= 20; u++) await bulk(u, u * 1000, 100);
		const f = fakeFetch();
		const seen = new Set<string>();
		for (let t = 1; t <= 4; t++) {
			const before = f.calls.length;
			await run(f, 40, db, at(`2026-11-14T12:0${t}:00.000Z`));
			const tickTokens = new Set(f.calls.slice(before).map((x) => x.token));
			expect(tickTokens.size).toBe(6);
			for (const tok of tickTokens) seen.add(tok);
		}
		expect(seen.size).toBe(20);
	});

	it('a user the budget cannot reach is not marked served and goes first next time', async () => {
		await manyUsers(1, 3);
		for (let u = 1; u <= 3; u++) await bulk(u, u * 1000, 10);
		const f = fakeFetch();
		await run(f, 2, db, at('2026-11-14T12:01:00.000Z'));
		expect(f.calls.map((x) => x.token)).toEqual(['tok-1', 'tok-2']);
		expect(await jobState(3)).toBeNull();
		await run(f, 2, db, at('2026-11-14T12:02:00.000Z'));
		expect(f.calls.slice(2).map((x) => x.token)).toEqual(['tok-3', 'tok-1']);
	});
});

describe('the job_state flags', () => {
	const slow = at('2026-11-14T12:10:00.000Z');

	it('records served_at and sets every flag whose selection came back short on a slow tick', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await run(fakeFetch(), 40, db, slow);
		expect(await jobState(1)).toEqual({
			user_id: 1,
			served_at: slow.toISOString(),
			enrich_done: 1,
			snap_day: NEVER, // no wants: not looked at again until a sync resets it
			unpriced_done: 1,
			stale_day: TODAY,
			auth_failed_at: null,
			retry_at: null,
			reset_at: ''
		});
	});

	it('on a non-slow tick only the enrichment flag can be set', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await run(fakeFetch(), 40, db, at('2026-11-14T12:03:00.000Z'));
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, snap_day: '', unpriced_done: 0, stale_day: '' });
	});

	it('a selection that used the whole limit is not short: its flag stays 0 and the priorities that never ran stay 0', async () => {
		await addUser(1, 'BRL');
		await bulk(1, 1000, 6);
		await run(fakeFetch(), 6, db, slow); // limit 6 returned 6 rows
		expect(await jobState(1)).toMatchObject({ served_at: slow.toISOString(), enrich_done: 0, snap_day: '', unpriced_done: 0, stale_day: '' });
	});

	it('a short selection sets its flag even when the rest of the share is then used up by a later priority', async () => {
		await addUser(1, 'BRL');
		await bulk(1, 1000, 2); // P1: 2 of the 5 allowed
		await bulk(1, 2000, 3, { enrichedAt: ago(2) }); // P3: 3, exactly what is left
		await run(fakeFetch(), 5, db, slow);
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, snap_day: NEVER, unpriced_done: 0, stale_day: '' });
	});

	it('a tick cut off by the rate limit does not mark the unprocessed rows as done', async () => {
		await addUser(1, 'BRL');
		await bulk(1, 1000, 3);
		const f = fakeFetch((_c, n) => (n === 1 ? { remaining: 2 } : undefined));
		expect(await run(f, 40, db, slow)).toMatchObject({ stoppedBy: 'rate' });
		expect(f.calls).toHaveLength(1);
		expect(await jobState(1)).toMatchObject({ served_at: slow.toISOString(), enrich_done: 0, snap_day: '', unpriced_done: 0, stale_day: '' });
	});

	it('snap_day follows the wants selection (next look = when the prices turn 5 h old)', async () => {
		await addUser(1, 'BRL');
		await bulk(1, 1000, 3, { enrichedAt: ago(2), kind: 'wants' });
		await run(fakeFetch(), 40, db, slow);
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, snap_day: '2026-11-14T17:10:00.000Z', unpriced_done: 1, stale_day: TODAY });
		const f = fakeFetch();
		await run(f, 40, db, at('2026-11-14T12:50:00.000Z')); // looked again: all fresh
		expect(f.calls).toHaveLength(0);
		await run(f, 40, db, at('2026-11-14T17:20:00.000Z'));
		expect(f.calls).toHaveLength(3);
	});

	it('a failed final write leaves no flags behind', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const broken = new Proxy(db, {
			get(target, prop) {
				if (prop === 'batch') return () => Promise.reject(new Error('down'));
				const v = Reflect.get(target, prop, target);
				return typeof v === 'function' ? v.bind(target) : v;
			}
		});
		await run(fakeFetch(), 40, broken, slow);
		expect(await jobState(1)).toBeNull();
	});
});

describe('targeted retry of backed-off pairs', () => {
	const t0 = at('2026-11-14T12:00:00.000Z');

	it('a 5xx makes the user done with retry_at = the pair retry_after; nothing queries the user until then', async () => {
		await addUser(1, 'BRL');
		for (let u = 2; u <= 31; u++) await addUser(u, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await markAllDone();
		await db.prepare("UPDATE job_state SET enrich_done = 0 WHERE user_id = 1").run();
		const f = fakeFetch(() => ({ status: 503 }));
		await run(f, 40, db, t0);
		expect(f.calls).toHaveLength(1);
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, unpriced_done: 1, retry_at: '2026-11-14T13:00:00.000Z' });
		const idleSlow = counting();
		await run(f, 40, idleSlow.db, at('2026-11-14T12:20:00.000Z'));
		expect(idleSlow.stats.prepares).toBeLessThanOrEqual(4); // pick + the three prune statements
		const idle = counting();
		await run(f, 40, idle.db, at('2026-11-14T12:59:00.000Z'));
		expect(idle.stats.prepares).toBe(1);
		expect(f.calls).toHaveLength(1);
	});

	it('at retry_at the user is picked, the pair refetched and, on success, retry_at is cleared by the next slow tick', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		let fail = true;
		const f = fakeFetch(() => (fail ? { status: 503 } : undefined));
		await run(f, 40, db, t0);
		fail = false;
		await run(f, 40, db, at('2026-11-14T13:01:00.000Z')); // non-slow: priority 1 only, retry_at stays due
		expect(f.calls).toHaveLength(2);
		expect(await enrichedCount()).toBe(1);
		expect(await backoff(1)).toBeNull();
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, snap_day: '', retry_at: '2026-11-14T13:00:00.000Z' });
		const next = counting();
		await run(f, 40, next.db, at('2026-11-14T13:02:00.000Z'));
		expect(next.stats.prepares).toBe(1); // not picked every minute while waiting for the slow tick
		await run(f, 40, db, at('2026-11-14T13:10:00.000Z'));
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, snap_day: NEVER, unpriced_done: 1, stale_day: TODAY, retry_at: null });
	});

	it('a due retry on a slow tick re-evaluates every priority and clears retry_at when nothing failed again', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		let fail = true;
		const f = fakeFetch(() => (fail ? { status: 500 } : undefined));
		await run(f, 40, db, t0);
		fail = false;
		await run(f, 40, db, at('2026-11-14T13:10:00.000Z'));
		expect(f.calls).toHaveLength(2);
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, unpriced_done: 1, snap_day: NEVER, stale_day: TODAY, retry_at: null });
	});

	it('a repeated failure moves retry_at to the new, doubled retry_after', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const f = fakeFetch(() => ({ status: 503 }));
		await run(f, 40, db, t0);
		await run(f, 40, db, at('2026-11-14T13:00:00.000Z'));
		expect(await backoff(1)).toEqual({ fail_count: 2, retry_after: '2026-11-14T15:00:00.000Z' });
		expect((await jobState(1))!.retry_at).toBe('2026-11-14T15:00:00.000Z');
	});

	it('keeps the earliest of a retry_at still in the future and the new failures', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await addRelease(2, ago(1));
		await owns(1, 2);
		await setBackoff(2, 1, '2026-11-14T12:30:00.000Z'); // the pair that retry_at stands for
		await db.prepare("INSERT INTO job_state (user_id, retry_at) VALUES (1, '2026-11-14T12:30:00.000Z')").run();
		await run(fakeFetch(() => ({ status: 503 })), 40, db, t0);
		expect((await jobState(1))!.retry_at).toBe('2026-11-14T12:30:00.000Z');
		await db.prepare("UPDATE job_state SET retry_at = '2026-11-14T20:00:00.000Z', enrich_done = 0").run();
		await db.prepare('DELETE FROM fetch_backoff').run();
		await run(fakeFetch(() => ({ status: 503 })), 40, db, t0);
		expect((await jobState(1))!.retry_at).toBe('2026-11-14T13:00:00.000Z');
	});

	it('users without a due retry_at are not rescanned: with 30 done users and one due user only that user gets queries', async () => {
		for (let u = 1; u <= 31; u++) await addUser(u, 'BRL');
		await addRelease(1);
		await owns(31, 1);
		await markAllDone();
		await db.prepare("UPDATE job_state SET retry_at = '2026-11-14T11:59:00.000Z' WHERE user_id = 31").run();
		await db.prepare("UPDATE job_state SET retry_at = '2026-11-14T18:00:00.000Z' WHERE user_id = 5").run();
		const c = counting();
		const f = fakeFetch();
		await run(f, 40, c.db, at('2026-11-14T12:01:00.000Z'));
		expect(f.calls.map((x) => x.token)).toEqual(['tok-31']);
		expect(c.stats.sqls.filter((q) => q.includes('FROM collection_items'))).toHaveLength(1);
		expect(c.stats.prepares).toBeLessThanOrEqual(10);
	});

	it('a pair still in backoff when another one is retried keeps retry_at set (it is not lost)', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await addRelease(2);
		await owns(1, 2);
		await setBackoff(2, 1, '2026-11-14T18:00:00.000Z'); // failed earlier, not due yet
		let fail = true;
		const f = fakeFetch(() => (fail ? { status: 503 } : undefined));
		await run(f, 40, db, t0); // release 1 fails: retry_at 13:00
		expect((await jobState(1))!.retry_at).toBe('2026-11-14T13:00:00.000Z');
		fail = false;
		await run(f, 40, db, at('2026-11-14T13:10:00.000Z')); // release 1 succeeds, release 2 is still in backoff
		expect(f.calls.map((c) => c.id)).toEqual([1, 1]);
		expect((await jobState(1))!.retry_at).toBe('2026-11-14T18:00:00.000Z');
		await run(f, 40, db, at('2026-11-14T18:10:00.000Z'));
		expect(f.calls.map((c) => c.id)).toEqual([1, 1, 2]);
		expect((await jobState(1))!.retry_at).toBeNull();
	});

	it('six due users on a slow tick stay within 50 statements and 100 parameters', async () => {
		await manyUsers(1, 6);
		for (let u = 1; u <= 6; u++) {
			const base = u * 10;
			await addRelease(base + 1);
			await owns(u, base + 1);
			await addRelease(base + 2, ago(2));
			await wants(u, base + 2);
			await addRelease(base + 3, ago(2));
			await owns(u, base + 3);
			await addRelease(base + 4, ago(2));
			await owns(u, base + 4);
			await price(base + 4, u % 2 ? 'BRL' : 'EUR', ago(10));
		}
		await markAllDone();
		await db.prepare("UPDATE job_state SET retry_at = '2026-11-14T11:00:00.000Z'").run();
		const c = counting();
		const f = fakeFetch();
		await run(f, 40, c.db);
		expect(f.calls).toHaveLength(24);
		expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
	});

	it('there is no daily reset: a done user stays done across 00:00 UTC', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await markAllDone('2026-11-14');
		const f = fakeFetch();
		const c = counting();
		await run(f, 40, c.db, at('2026-11-14T23:59:00.000Z'));
		await run(f, 40, c.db, at('2026-11-15T00:00:00.000Z'));
		expect(c.stats.prepares).toBeLessThanOrEqual(1 + 6 + 2); // the 00:00 tick is slow (three prune statements instead of one), and a new day brings snap_day / stale_day passes
		expect(f.calls).toHaveLength(0);
		expect(c.stats.sqls.some((q) => q.startsWith('UPDATE job_state'))).toBe(false);
	});
});

describe('a sync finishing during a tick', () => {
	/** A fetch that first runs `before` (the sync-done hook landing mid-tick), then answers like the fake. */
	const withHook = (f: ReturnType<typeof fakeFetch>, before: () => Promise<unknown>) =>
		((async (input: string | URL | Request, init?: RequestInit) => {
			await before();
			return f.fetch(input, init);
		}) as typeof fetch);

	it("keeps the flags the sync reset left (not done) and only updates served_at; the next tick picks the user again", async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const start = at('2026-11-14T12:10:00.000Z');
		const f = fakeFetch();
		const hooked = withHook(f, () =>
			db
				.prepare(
					`INSERT INTO job_state (user_id, reset_at) VALUES (1, '2026-11-14T12:10:02.000Z')
					 ON CONFLICT(user_id) DO UPDATE SET enrich_done = 0, unpriced_done = 0, snap_day = '', reset_at = excluded.reset_at`
				)
				.run()
		);
		await runTick({ ...tickEnv, DB: strictDb }, start, 40, { fetch: hooked, sleep: async () => {} });
		expect(f.calls).toHaveLength(1);
		expect(await jobState(1)).toMatchObject({
			served_at: start.toISOString(),
			enrich_done: 0,
			unpriced_done: 0,
			snap_day: '',
			reset_at: '2026-11-14T12:10:02.000Z'
		});
		// the next tick picks the user again and, finding nothing left, marks it done
		const next = counting();
		await run(fakeFetch(), 40, next.db, at('2026-11-14T12:11:00.000Z'));
		expect(next.stats.prepares).toBeGreaterThan(1);
		expect(await jobState(1)).toMatchObject({ enrich_done: 1 });
	});

	it('a failure of this tick is still recorded as retry_at when the sync reset landed', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const f = fakeFetch(() => ({ status: 503 }));
		const hooked = withHook(f, () => db.prepare("INSERT INTO job_state (user_id, reset_at) VALUES (1, '2026-11-14T12:10:02.000Z')").run());
		await runTick({ ...tickEnv, DB: strictDb }, at('2026-11-14T12:10:00.000Z'), 40, { fetch: hooked, sleep: async () => {} });
		expect(await jobState(1)).toMatchObject({ enrich_done: 0, retry_at: '2026-11-14T13:10:00.000Z' });
	});

	it('a reset older than the tick start does not hold the flags back', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await db.prepare("INSERT INTO job_state (user_id, reset_at) VALUES (1, '2026-11-14T11:00:00.000Z')").run();
		await run(fakeFetch(), 40, db, at('2026-11-14T12:10:00.000Z'));
		expect(await jobState(1)).toMatchObject({ enrich_done: 1, unpriced_done: 1, reset_at: '2026-11-14T11:00:00.000Z' });
	});
});

describe('authorization failures', () => {
	it('a 401 sets auth_failed_at; the user is not picked again for 24 hours, then is', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		const t0 = at('2026-11-14T12:01:00.000Z');
		const f = fakeFetch(() => ({ status: 401 }));
		await run(f, 40, db, t0);
		expect(f.calls).toHaveLength(1);
		expect(await jobState(1)).toMatchObject({ auth_failed_at: t0.toISOString() });
		expect(await count('SELECT COUNT(*) AS n FROM users WHERE id = 1 AND token_enc IS NOT NULL')).toBe(1);
		const idle = counting();
		await run(f, 40, idle.db, at('2026-11-14T12:02:00.000Z'));
		await run(f, 40, idle.db, at('2026-11-15T06:03:00.000Z'));
		await run(f, 40, idle.db, at('2026-11-15T12:01:00.000Z')); // exactly 24 hours: not older than 24 hours
		expect(f.calls).toHaveLength(1);
		expect(idle.stats.prepares).toBe(3); // one pick each
		await run(f, 40, db, at('2026-11-15T12:02:00.000Z'));
		expect(f.calls).toHaveLength(2);
		expect(await jobState(1)).toMatchObject({ auth_failed_at: '2026-11-15T12:02:00.000Z' });
	});

	it('a token that cannot be decrypted sets auth_failed_at too, and the other users go on', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		await db.prepare("UPDATE users SET token_enc = 'garbage' WHERE id = 1").run();
		await bulk(1, 1000, 2);
		await bulk(2, 2000, 2);
		const f = fakeFetch();
		await run(f);
		expect(f.calls.map((c) => c.token)).toEqual(['tok-2', 'tok-2']);
		expect((await jobState(1))!.auth_failed_at).toBe(NOW.toISOString());
		expect((await jobState(2))!.auth_failed_at).toBeNull();
	});

	it('a success after the 24 hours clears auth_failed_at', async () => {
		await addUser(1, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await db.prepare("INSERT INTO job_state (user_id, auth_failed_at) VALUES (1, '2026-11-12T00:00:00.000Z')").run();
		await run(fakeFetch());
		expect((await jobState(1))!.auth_failed_at).toBeNull();
	});
});

describe('selection details', () => {
	it('a D1 error in one selection is logged with its priority and the later priorities still run', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1); // priority 2
		await addRelease(2, ago(2));
		await owns(1, 2); // priority 3
		const flaky = new Proxy(strictDb, {
			get(target, prop) {
				const v = Reflect.get(target, prop, target);
				if (prop === 'prepare') {
					return (sql: string) => {
						if (sql.includes('rp.checked_at IS NULL')) throw new Error('boom secret');
						return target.prepare(sql);
					};
				}
				return typeof v === 'function' ? v.bind(target) : v;
			}
		});
		const f = fakeFetch();
		await run(f, 40, flaky);
		expect(f.calls.map((x) => x.id)).toEqual([2]);
		expect(errors.mock.calls.map((a) => a.join(' '))).toContain('[disclens:tick] d1_error=p2');
		expect((await jobState(1))!.snap_day).toBe(''); // a selection that failed decides nothing
	});

	it('a D1 error while picking users is logged, nothing else runs and nothing throws', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		await addUser(1, 'BRL');
		const f = fakeFetch();
		const flaky = new Proxy(strictDb, {
			get(target, prop) {
				const v = Reflect.get(target, prop, target);
				if (prop === 'prepare') return (sql: string) => (sql.includes('job_state') ? (() => { throw new Error('boom'); })() : target.prepare(sql));
				return typeof v === 'function' ? v.bind(target) : v;
			}
		});
		expect(await run(f, 40, flaky)).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(errors.mock.calls.map((a) => a.join(' '))).toContain('[disclens:tick] d1_error=users');
	});

	it.each([
		[
			'held only by a user without a token',
			async () => {
				await addUser(1, 'BRL', false);
				await addRelease(1);
				await owns(1, 1);
			}
		],
		[
			'held by nobody',
			async () => {
				await addUser(1, 'BRL');
				await addRelease(1);
			}
		],
		[
			'whose only serviceable pair is in backoff',
			async () => {
				await addUser(1, 'BRL');
				await addRelease(1);
				await owns(1, 1);
				await setBackoff(1, 1, '2026-11-14T13:00:00.000Z');
			}
		]
	])('an unenriched release %s is not fetched', async (_n, setup) => {
		await setup();
		const f = fakeFetch();
		expect(await run(f)).toEqual({ enriched: 0, priced: 0, stoppedBy: 'empty' });
		expect(f.calls).toHaveLength(0);
	});

	it('a release serviceable by a second user is fetched with that user while the first has no token', async () => {
		await addUser(1, 'BRL', false);
		await addUser(2, 'EUR');
		await addRelease(1);
		await owns(1, 1);
		await owns(2, 1);
		const f = fakeFetch();
		await run(f);
		expect(f.calls.map((x) => [x.token, x.currency])).toEqual([['tok-2', 'EUR']]);
	});

	it('two users of the same currency holding the same pending release cost one call each: data is per user', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'BRL');
		await addRelease(1);
		await owns(1, 1);
		await owns(2, 1);
		const f = fakeFetch();
		expect(await run(f)).toEqual({ enriched: 2, priced: 2, stoppedBy: 'empty' });
		expect(f.calls.map((x) => x.token).sort()).toEqual(['tok-1', 'tok-2']);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE id = 1 AND enriched_at IS NOT NULL')).toBe(2);
	});
});

describe('configurable slow-tick interval', () => {
	const slowCalls = async (every: number | undefined, when: string) => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		const f = fakeFetch();
		await runTick({ ...tickEnv, DB: strictDb }, at(when), 40, { fetch: f.fetch, sleep: async () => {} }, 6, every);
		return f.calls.length;
	};
	it('keeps 10 minutes when no interval is passed', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		const f = fakeFetch();
		await runTick({ ...tickEnv, DB: strictDb }, at('2026-11-14T12:07:00.000Z'), 40, { fetch: f.fetch, sleep: async () => {} });
		expect(f.calls).toHaveLength(0);
	});
	it('interval 1: every minute is a slow tick', async () => {
		expect(await slowCalls(1, '2026-11-14T12:07:00.000Z')).toBe(1);
	});
	it('slow = UTC minute of the day divisible by the interval', async () => {
		expect(await slowCalls(45, '2026-11-14T12:15:00.000Z')).toBe(0); // minute 735, 735 % 45 = 15
		await db.batch(['job_state', 'price_snapshots', 'release_prices'].map((t) => db.prepare(`DELETE FROM ${t}`)));
		const f = fakeFetch();
		await runTick({ ...tickEnv, DB: strictDb }, at('2026-11-14T13:30:00.000Z'), 40, { fetch: f.fetch, sleep: async () => {} }, 6, 45);
		expect(f.calls).toHaveLength(1); // minute 810 = 18 x 45
	});
});

describe('want snapshots rotate', () => {
	it('with one day covering only 2 of 6 wants, every want gets a snapshot within 3 days', async () => {
		await addUser(1, 'BRL');
		for (let id = 1; id <= 6; id++) {
			await addRelease(id, ago(2));
			await wants(1, id);
		}
		const f = fakeFetch();
		for (const day of ['14', '15', '16']) {
			await runTick({ ...tickEnv, DB: strictDb }, at(`2026-11-${day}T12:00:00.000Z`), 2, { fetch: f.fetch, sleep: async () => {} }, 6, 1);
		}
		expect(f.calls.map((c) => c.id).sort()).toEqual([1, 2, 3, 4, 5, 6]);
		expect(await count('SELECT COUNT(DISTINCT release_id) AS n FROM price_snapshots')).toBe(6);
	});
});

describe('pruning old rows', () => {
	const seedOld = async () => {
		await addUser(1, 'BRL');
		await db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES ('old', 1, ?), ('live', 1, ?)").bind(ago(1), '2027-01-01T00:00:00.000Z').run();
		await rawSnapshot(1, 1, '2026-08-01'); // 105 days old
		await rawSnapshot(1, 2, '2026-09-01'); // 74 days old
	};
	it('a slow tick deletes expired sessions and price snapshots older than 90 days, and only those', async () => {
		await seedOld();
		await run(fakeFetch());
		expect((await db.prepare('SELECT id FROM sessions').all()).results).toEqual([{ id: 'live' }]);
		expect((await db.prepare('SELECT release_id FROM price_snapshots').all()).results).toEqual([{ release_id: 2 }]);
	});
	it('off the slow ticks they are kept', async () => {
		await seedOld();
		await run(fakeFetch(), 40, strictDb, at('2026-11-14T12:07:00.000Z'));
		expect(await count('SELECT COUNT(*) AS n FROM sessions')).toBe(2);
		expect(await count('SELECT COUNT(*) AS n FROM price_snapshots')).toBe(2);
	});
	it('the prune statements are driven by an index, not a table scan', async () => {
		for (const sql of [
			'DELETE FROM sessions WHERE expires_at < ?',
			'DELETE FROM price_snapshots WHERE day < ?',
			'DELETE FROM fetch_backoff WHERE retry_after < ?'
		]) {
			const plan = (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind('x').all<{ detail: string }>()).results.map((r) => r.detail).join(' | ');
			expect(plan, sql).toMatch(/USING (COVERING )?INDEX/);
		}
	});
});

describe('next-look statement', () => {
	it('is driven by the primary key of job_state (no scan of all users)', async () => {
		const plan = (
			await db.prepare(`EXPLAIN QUERY PLAN ${lookSql(3)}`).bind('a', 'b', 'c', 'd', '~look', 1, 2, 3).all<{ detail: string }>()
		).results.map((r) => r.detail);
		const first = plan.find((d) => /job_state/.test(d)) ?? '';
		expect(first).toMatch(/SEARCH job_state/);
		expect(plan.join(' | ')).not.toMatch(/SCAN job_state/);
	});
});

describe('pruning old backoff rows', () => {
	it('a 10-minute tick deletes rows whose retry_after is over 30 days in the past, and only those', async () => {
		await addUser(1, 'BRL');
		await rawBackoff(1, 1, 5, '2026-10-01T00:00:00.000Z'); // 44 days ago
		await rawBackoff(1, 2, 5, '2026-10-20T00:00:00.000Z'); // 25 days ago
		await rawBackoff(1, 3, 5, '2026-11-20T00:00:00.000Z'); // future
		await run(fakeFetch());
		expect(await count('SELECT COUNT(*) AS n FROM fetch_backoff')).toBe(2);
		expect(await backoff(1)).toBeNull();
	});

	it('off the 10-minute mark nothing is pruned', async () => {
		await addUser(1, 'BRL');
		await rawBackoff(1, 1, 5, '2026-10-01T00:00:00.000Z');
		await run(fakeFetch(), 40, strictDb, at('2026-11-14T12:07:00.000Z'));
		expect(await count('SELECT COUNT(*) AS n FROM fetch_backoff')).toBe(1);
	});
});

/** Today's snapshot of a release for the first user of `currency`. */
const snapshotRow = (releaseId: number, currency: string) =>
	db
		.prepare('SELECT lowest_price, num_for_sale FROM price_snapshots WHERE release_id = ? AND user_id IN (SELECT id FROM users WHERE currency = ?) AND day = ? ORDER BY user_id')
		.bind(releaseId, currency, TODAY)
		.first<{ lowest_price: number; num_for_sale: number }>();

describe('fix round 4', () => {
	const slowAt = at('2026-11-14T12:10:00.000Z');
	const hooked = (f: ReturnType<typeof fakeFetch>, before: () => Promise<unknown>) =>
		((async (input: string | URL | Request, init?: RequestInit) => {
			await before();
			return f.fetch(input, init);
		}) as typeof fetch);

	describe('a rate stop on the last row of a selection leaves the flag not done', () => {
		for (const how of ['429', 'low remaining'] as const) {
			const answer = (): Reply => (how === '429' ? { status: 429 } : { remaining: 3 });
			it(`priority 1, ${how}`, async () => {
				await addUser(1, 'BRL');
				for (const i of [1, 2]) {
					await addRelease(i);
					await owns(1, i);
				}
				await run(fakeFetch((_c, n) => (n >= 2 ? answer() : undefined)), 40, db, NOW);
				expect((await jobState(1))!.enrich_done).toBe(0);
			});
			it(`priority 2, ${how}`, async () => {
				await addUser(1, 'BRL');
				await addRelease(1, ago(2));
				await wants(1, 1);
				await run(fakeFetch(answer), 40, db, slowAt);
				expect((await jobState(1))!.snap_day).toBe('');
			});
			it(`priority 3, ${how}`, async () => {
				await addUser(1, 'BRL');
				await addRelease(1, ago(2));
				await owns(1, 1);
				await run(fakeFetch(answer), 40, db, slowAt);
				expect((await jobState(1))!.unpriced_done).toBe(0);
			});
			it(`priority 4, ${how}`, async () => {
				await addUser(1, 'BRL');
				await addRelease(1, ago(2));
				await owns(1, 1);
				await price(1, 'BRL', ago(10));
				await run(fakeFetch(answer), 40, db, slowAt);
				expect((await jobState(1))!.stale_day).toBe('');
			});
		}
	});

	describe('users that hold the same release never share a fetch or a row', () => {
		it('B holds the release in the collection, A wants it: each is fetched with its own token and only A gets a snapshot', async () => {
			await addUser(1, 'BRL'); // served first
			await addUser(2, 'BRL');
			await addRelease(7, ago(2));
			await owns(1, 7);
			await wants(2, 7);
			const f = fakeFetch();
			await run(f, 40, db, slowAt);
			expect(f.calls.map((c) => c.token).sort()).toEqual(['tok-1', 'tok-2']);
			expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 7 AND user_id = 1')).toBe(0);
			expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 7 AND user_id = 2')).toBe(1);
			expect(await count('SELECT COUNT(*) AS n FROM release_prices WHERE release_id = 7')).toBe(2);
			expect((await jobState(2))!.snap_day).toBe('2026-11-14T17:10:00.000Z');
		});

		it('a failure for one user backs off only that user: the other user is fetched and priced', async () => {
			await addUser(1, 'BRL');
			await addUser(2, 'BRL');
			await addRelease(7, ago(2));
			await owns(1, 7);
			await wants(2, 7);
			const f = fakeFetch((c) => (c.token === 'tok-1' ? { status: 503 } : {}));
			await run(f, 40, db, slowAt);
			expect(f.calls).toHaveLength(2);
			expect(await count('SELECT COUNT(*) AS n FROM fetch_backoff WHERE user_id = 1 AND release_id = 7')).toBe(1);
			expect(await count('SELECT COUNT(*) AS n FROM fetch_backoff WHERE user_id = 2')).toBe(0);
			expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE user_id = 2 AND release_id = 7')).toBe(1);
			expect((await jobState(1))!.retry_at).toBe('2026-11-14T13:10:00.000Z');
			expect((await jobState(2))!.retry_at).toBeNull();
		});

		it('priority 1 enriches and prices the own row of each holder, and writes the snapshot only for the user who wants it', async () => {
			await addUser(1, 'BRL');
			await addUser(2, 'BRL');
			await addRelease(7);
			await owns(1, 7);
			await wants(2, 7);
			const f = fakeFetch();
			const r = await run(f, 40, db, NOW);
			expect(f.calls).toHaveLength(2);
			expect(r.enriched).toBe(2);
			expect(await enrichedCount()).toBe(2);
			expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 7 AND user_id = 2')).toBe(1);
			expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 7 AND user_id = 1')).toBe(0);
		});
	});

	describe('backed-off pairs are not lost when flags go done', () => {
		it('a pair put in backoff earlier: the user ends done with retry_at = its retry_after, and is retried then', async () => {
			await addUser(1, 'BRL');
			await addRelease(7);
			await owns(1, 7);
			await setBackoff(7, 1, '2026-11-14T18:00:00.000Z');
			const f = fakeFetch();
			await run(f, 40, db, NOW);
			expect(f.calls).toHaveLength(0);
			expect(await jobState(1)).toMatchObject({ enrich_done: 1, retry_at: '2026-11-14T18:00:00.000Z' });
			await run(f, 40, db, at('2026-11-14T18:01:00.000Z'));
			expect(f.calls.map((c) => c.id)).toEqual([7]);
			expect(await enrichedCount()).toBe(1);
		});

		it('takes the earliest of the stored pair and the failures of this tick', async () => {
			await addUser(1, 'BRL');
			await addRelease(7);
			await owns(1, 7);
			await addRelease(8);
			await owns(1, 8);
			await setBackoff(7, 1, '2026-11-14T12:30:00.000Z');
			await run(fakeFetch(() => ({ status: 503 })), 40, db, NOW);
			expect((await jobState(1))!.retry_at).toBe('2026-11-14T12:30:00.000Z');
		});

		it('six users going done with pending pairs stay within 50 statements and 100 parameters', async () => {
			await manyUsers(1, 6);
			for (let u = 1; u <= 6; u++) {
				const base = u * 10;
				await addRelease(base + 1);
				await owns(u, base + 1);
				await addRelease(base + 2, ago(2));
				await wants(u, base + 2);
				await addRelease(base + 3, ago(2));
				await owns(u, base + 3);
				await addRelease(base + 4, ago(2));
				await owns(u, base + 4);
				await price(base + 4, u % 2 ? 'BRL' : 'EUR', ago(10));
				await addRelease(base + 5, ago(2));
				await owns(u, base + 5);
				await setBackoff(base + 5, 1, '2026-11-14T18:00:00.000Z', u % 2 ? 'BRL' : 'EUR');
			}
			const c = counting();
			const f = fakeFetch();
			await run(f, 40, c.db, slowAt);
			expect(f.calls).toHaveLength(24);
			for (let u = 1; u <= 6; u++) expect((await jobState(u))!.retry_at).toBe('2026-11-14T18:00:00.000Z');
			expect(c.stats.sqls.filter((q) => q.includes('MIN(b.retry_after)') && q.includes('UNION SELECT release_id FROM wants'))).toHaveLength(6);
			expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
			expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
		});
	});

	describe('reset_at race', () => {
		it('a reset stamped exactly at the tick start (a tie) does not let the tick set done flags', async () => {
			await addUser(1, 'BRL');
			await addRelease(1);
			await owns(1, 1);
			await db.prepare("INSERT INTO job_state (user_id, reset_at) VALUES (1, '2026-11-14T12:10:00.000Z')").run();
			await run(fakeFetch(), 40, db, slowAt);
			expect(await jobState(1)).toMatchObject({ enrich_done: 0, unpriced_done: 0, snap_day: '' });
		});
	});

	describe('budget left over', () => {
		it('a second pass gives the unused budget to users whose selection was cut off by their share', async () => {
			await manyUsers(1, 3);
			await bulk(1, 1000, 100);
			await bulk(2, 2000, 3);
			await bulk(3, 3000, 3);
			const c = counting();
			const f = fakeFetch();
			const r = await run(f, 40, c.db);
			expect([calledBy(f, 1), calledBy(f, 2), calledBy(f, 3)]).toEqual([34, 3, 3]);
			expect(r.stoppedBy).toBe('budget');
			expect(c.stats.prepares).toBeLessThanOrEqual(50);
		expect(c.stats.trips).toBeLessThanOrEqual(40);
			expect(await jobState(1)).toMatchObject({ enrich_done: 0 });
			expect(await enrichedCount()).toBe(40);
		});
	});

	describe('a late 401', () => {
		it('does not write auth_failed_at for a user whose token changed (login) during the tick', async () => {
			await addUser(1, 'BRL');
			await addRelease(1);
			await owns(1, 1);
			const f = fakeFetch(() => ({ status: 401 }));
			const hook = hooked(f, async () => {
				await db.prepare("UPDATE users SET token_enc = 'fresh-token' WHERE id = 1").run();
				await db.prepare('DELETE FROM job_state WHERE user_id = 1').run();
			});
			await runTick({ ...tickEnv, DB: strictDb }, NOW, 40, { fetch: hook, sleep: async () => {} });
			expect(await jobState(1)).toBeNull(); // nothing at all is written for a user whose token changed
		});

		it('a user logged in again during the tick keeps the state the login left: no stale flags, no served_at', async () => {
			await addUser(1, 'BRL');
			await addRelease(1);
			await owns(1, 1);
			const f = fakeFetch();
			const hook = hooked(f, async () => {
				await db.prepare("UPDATE users SET token_enc = 'fresh-token' WHERE id = 1").run();
			});
			await runTick({ ...tickEnv, DB: strictDb }, NOW, 40, { fetch: hook, sleep: async () => {} });
			expect(f.calls).toHaveLength(1);
			expect(await jobState(1)).toBeNull();
		});
	});
});

describe('fix round 5', () => {
	const slowAt = at('2026-11-14T12:10:00.000Z');

	it('a user deleted during the tick does not roll the other users writes back', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		await addRelease(1);
		await owns(1, 1);
		await addRelease(2);
		await owns(2, 2);
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const f = fakeFetch();
		const inner = f.fetch;
		let deleted = false;
		const hook = (async (input: string | URL | Request, init?: RequestInit) => {
			if (!deleted) {
				deleted = true;
				await db.prepare('DELETE FROM users WHERE id = 1').run();
			}
			return inner(input, init);
		}) as typeof fetch;
		const r = await runTick({ ...tickEnv, DB: strictDb }, NOW, 40, { fetch: hook, sleep: async () => {} });
		expect(errors).not.toHaveBeenCalled();
		expect(r.enriched).toBe(2);
		expect(await jobState(1)).toBeNull();
		expect(await jobState(2)).toMatchObject({ enrich_done: 1, served_at: NOW.toISOString() });
		expect(await enrichedCount()).toBe(1); // the deleted user's rows went with it (cascade); no price row was written for it
		expect(await count('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = 1')).toBe(0);
		expect(await count('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = 2')).toBe(1);
	});

	it('two users enriching the same release in one tick each write their own row and count it once each', async () => {
		await addUser(1, 'BRL');
		await addUser(2, 'EUR');
		await addRelease(1);
		await owns(1, 1);
		await owns(2, 1);
		const c = counting();
		const f = fakeFetch();
		const r = await run(f, 40, c.db);
		expect(f.calls).toHaveLength(2);
		expect(r.enriched).toBe(2);
		const enrichSql = c.stats.sqls.filter((q) => q.startsWith('UPDATE releases SET country'));
		expect(enrichSql).toHaveLength(2); // one statement per user: a statement never touches two users' rows
		expect(enrichSql.every((q) => q.split('WHEN').length - 1 === 1)).toBe(true);
		expect(await enrichedCount()).toBe(2);
		expect(await count('SELECT COUNT(*) AS n FROM release_prices')).toBe(2);
	});

	it('a failure of one user never changes the retry_at of another user holding the same release', async () => {
		await addUser(1, 'BRL'); // served first, fails
		await addUser(2, 'BRL'); // done, holds the same release
		await addRelease(7);
		await owns(1, 7);
		await wants(2, 7);
		await markAllDone();
		await db.prepare('UPDATE job_state SET enrich_done = 0 WHERE user_id = 1').run();
		await run(fakeFetch(() => ({ status: 503 })), 40, db, NOW);
		expect((await jobState(1))!.retry_at).toBe('2026-11-14T13:00:00.000Z');
		expect((await jobState(2))!.retry_at).toBeNull();
		expect(await count('SELECT COUNT(*) AS n FROM fetch_backoff WHERE user_id = 2')).toBe(0);
	});

	it('reaches the worst case: five users cut at priority 4, a second pass, every pending-backoff lookup', async () => {
		await manyUsers(1, 6);
		for (let u = 1; u <= 5; u++) {
			const base = u * 100;
			const cur = u % 2 ? 'BRL' : 'EUR';
			await addRelease(base + 1); // P1
			await owns(u, base + 1);
			await addRelease(base + 2, ago(2)); // P2
			await wants(u, base + 2);
			await addRelease(base + 3, ago(2)); // P3
			await owns(u, base + 3);
			await bulk(u, base + 10, 20, { enrichedAt: ago(2), price: ago(10) }); // P4: more work than the share
			await addRelease(base + 9, ago(2)); // a pair in backoff
			await owns(u, base + 9);
			await price(base + 9, cur, ago(1));
			await setBackoff(base + 9, 1, '2026-11-14T18:00:00.000Z', cur);
		}
		await addRelease(601); // user 6 uses one call only
		await owns(6, 601);
		await addRelease(609, ago(2));
		await owns(6, 609);
		await price(609, 'EUR', ago(1));
		await setBackoff(609, 1, '2026-11-14T18:00:00.000Z', 'EUR');
		const c = counting();
		const f = fakeFetch();
		const r = await run(f, 40, c.db, slowAt);
		expect(f.calls).toHaveLength(40);
		expect(r.stoppedBy).toBe('budget');
		expect(c.stats.sqls.filter((q) => q.includes('MIN(b.retry_after)') && q.includes('UNION SELECT release_id FROM wants'))).toHaveLength(6);
		expect(c.stats.sqls.filter((q) => q.includes('rp.checked_at < ') && q.includes('collection_items ci')).length).toBe(11); // priority 4: 6 users in the first pass, the 5 cut ones again in the second
		for (let u = 1; u <= 6; u++) expect((await jobState(u))!.retry_at).toBe('2026-11-14T18:00:00.000Z');
		// The next look at the wants is part of the final batch now (it used to be one query per user: 43 round trips).
		expect(c.stats.trips).toBe(37);
		expect(c.stats.trips).toBeLessThanOrEqual(50);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(100);
	});
});

describe('tick size from the cron environment', () => {
	it('defaults to 6 calls and 3 users when missing or invalid', () => {
		for (const v of [{}, { TICK_BUDGET: '', TICK_USERS: 'abc' }, { TICK_BUDGET: '1.5', TICK_USERS: '3x' }, { TICK_BUDGET: undefined, TICK_USERS: null }]) {
			expect(parseTickSize(v)).toEqual({ budget: 6, users: 3, slowEvery: 1 });
		}
	});
	it('parses integers and clamps to 1..40 and 1..6', () => {
		expect(parseTickSize({ TICK_BUDGET: '10', TICK_USERS: '4' })).toEqual({ budget: 10, users: 4, slowEvery: 1 });
		expect(parseTickSize({ TICK_BUDGET: '0', TICK_USERS: '-2' })).toEqual({ budget: 1, users: 1, slowEvery: 1 });
		expect(parseTickSize({ TICK_BUDGET: '500', TICK_USERS: '99' })).toEqual({ budget: 40, users: 6, slowEvery: 1 });
		expect(parseTickSize({ TICK_BUDGET: ' 7 ', TICK_USERS: '2' })).toEqual({ budget: 7, users: 2, slowEvery: 1 });
	});
	it('reads TICK_SLOW_EVERY as integer minutes, clamped to 1..60, default 1', () => {
		expect(parseTickSize({ TICK_SLOW_EVERY: '10' }).slowEvery).toBe(10);
		expect(parseTickSize({ TICK_SLOW_EVERY: '0' }).slowEvery).toBe(1);
		expect(parseTickSize({ TICK_SLOW_EVERY: '500' }).slowEvery).toBe(60);
		for (const bad of ['', 'x', '2.5', undefined, null]) expect(parseTickSize({ TICK_SLOW_EVERY: bad }).slowEvery).toBe(1);
	});
	it('serves only the configured number of users per tick', async () => {
		await manyUsers(1, 5);
		for (let u = 1; u <= 5; u++) await bulk(u, u * 1000, 10);
		const f = fakeFetch();
		await runTick({ ...tickEnv, DB: strictDb }, NOW, 40, { fetch: f.fetch, sleep: async () => {} }, 2);
		expect(new Set(f.calls.map((c) => c.token)).size).toBe(2);
	});
});

describe('six-hour freshness of wanted prices', () => {
	const hoursAgo = (h: number, from: Date = NOW) => new Date(from.getTime() - h * 3_600_000).toISOString();

	it('a want checked 5 h 30 m ago is due; one checked 4 h ago is not', async () => {
		await addUser(1, 'BRL');
		for (const id of [1, 2]) {
			await addRelease(id, ago(2));
			await wants(1, id);
		}
		await price(1, 'BRL', hoursAgo(5.5));
		await price(2, 'BRL', hoursAgo(4));
		const f = fakeFetch();
		await run(f);
		expect(f.calls.map((c) => c.id)).toEqual([1]);
	});

	it('a want that was never priced is due', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		const f = fakeFetch();
		await run(f);
		expect(f.calls.map((c) => c.id)).toEqual([1]);
	});

	it('two refreshes on the same day leave one snapshot row for the release', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		const f = fakeFetch();
		await run(f, 40, db, at('2026-11-14T02:00:00.000Z'));
		await run(f, 40, db, at('2026-11-14T08:00:00.000Z'));
		expect(f.calls).toHaveLength(2);
		expect(await count("SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 1 AND day = '2026-11-14'")).toBe(1);
		expect(await count('SELECT COUNT(*) AS n FROM release_prices WHERE release_id = 1 AND checked_at = ?', '2026-11-14T08:00:00.000Z')).toBe(1);
	});

	it('a user whose wants are all fresh is looked at again later: picked once the earliest want turns 5 h old, with the same budget', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		const f = fakeFetch();
		await run(f, 40, db, at('2026-11-14T12:00:00.000Z'));
		expect(f.calls).toHaveLength(1);
		await run(f, 40, db, at('2026-11-14T12:10:00.000Z')); // fresh, nothing due
		await run(f, 40, db, at('2026-11-14T16:50:00.000Z')); // 4 h 50 m: not due yet
		expect(f.calls).toHaveLength(1);
		await run(f, 40, db, at('2026-11-14T17:30:00.000Z')); // 5 h 30 m: due
		expect(f.calls).toHaveLength(2);
	});

	it('the budget is still the cap: 50 stale wants, budget 40, 40 fetched', async () => {
		await addUser(1, 'BRL');
		await bulk(1, 1000, 50, { enrichedAt: ago(2), kind: 'wants', price: hoursAgo(7) });
		const f = fakeFetch();
		expect(await run(f, 40)).toMatchObject({ stoppedBy: 'budget' });
		expect(f.calls).toHaveLength(40);
	});
});

describe('next look at the wants (steady refresh)', () => {
	it('a user whose wants are all in backoff is next looked at when the earliest backoff ends (at least 30 min), not never', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await price(1, 'BRL', ago(10)); // due, but the fetch below fails and backs it off
		const t = at('2026-11-14T12:00:00.000Z');
		await run(fakeFetch(() => ({ status: 503 })), 40, db, t);
		const row = (await jobState(1))!;
		expect(row.retry_at).toBe('2026-11-14T13:00:00.000Z'); // first failure: 1 h backoff
		expect(row.snap_day).not.toBe(NEVER);
		expect(row.snap_day).toBe('2026-11-14T13:00:00.000Z'); // the backoff end, which is past the 30 minute floor
	});

	it('a backoff ending in less than 30 minutes still waits at least 30 minutes for the next look', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await price(1, 'BRL', ago(10));
		await setBackoff(1, 1, '2026-11-14T12:10:00.000Z', 'BRL'); // skipped by the selections, due in 10 min
		await run(fakeFetch(), 40, db, at('2026-11-14T12:00:00.000Z'));
		expect((await jobState(1))!.snap_day).toBe('2026-11-14T12:30:00.000Z');
	});

	it('a user with no wants is not picked again until a sync resets the flag', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await owns(1, 1);
		await price(1, 'BRL', NOW.toISOString());
		await run(fakeFetch(), 40, db, at('2026-11-14T12:10:00.000Z'));
		expect((await jobState(1))!.snap_day).toBe(NEVER);
		const c = counting();
		await run(fakeFetch(), 40, c.db, at('2026-11-14T18:00:00.000Z'));
		expect(c.stats.prepares).toBeLessThanOrEqual(4); // pick (nothing) + prune
		await db.prepare("UPDATE job_state SET snap_day = '' WHERE user_id = 1").run(); // what a finished sync does
		const picked = counting();
		await run(fakeFetch(), 40, picked.db, at('2026-11-14T18:10:00.000Z'));
		expect(picked.stats.prepares).toBeGreaterThan(4);
	});

	it('a user whose earliest want is due in 3 h is next looked at about 3 h later, not every 30 minutes', async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await price(1, 'BRL', new Date(NOW.getTime() - 2 * 3_600_000).toISOString()); // due 3 h from now
		await run(fakeFetch(), 40, db, at('2026-11-14T12:00:00.000Z'));
		expect((await jobState(1))!.snap_day).toBe('2026-11-14T15:00:00.000Z');
		const c = counting();
		const f = fakeFetch();
		await run(f, 40, c.db, at('2026-11-14T13:00:00.000Z'));
		expect(c.stats.prepares).toBeLessThanOrEqual(4);
		await run(f, 40, db, at('2026-11-14T15:10:00.000Z'));
		expect(f.calls).toHaveLength(1);
	});
});
