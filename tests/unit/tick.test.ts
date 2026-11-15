import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '../../src/lib/server/crypto';
import { runTick } from '../../src/lib/server/jobs/tick';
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
		const body = r.body ?? { country: 'Brazil', lowest_price: call.id / 10, num_for_sale: 3 };
		return new Response(status === 200 ? JSON.stringify(body) : '{}', { status, headers });
	}) as typeof fetch;
	return { calls, fetch: fetchFn };
}

const tickEnv = { DB: db, DISCOGS_CONSUMER_KEY: 'ck', DISCOGS_CONSUMER_SECRET: 'cs', TOKEN_ENC_KEY: TEST_KEY_B64 };
const run = (f: ReturnType<typeof fakeFetch>, budget?: number, database: D1Database = db) =>
	runTick({ ...tickEnv, DB: database }, NOW, budget, { fetch: f.fetch, sleep: async () => {} });

async function addUser(id: number, currency: string, withToken = true) {
	const tokenEnc = withToken ? await encrypt(JSON.stringify({ key: `tok-${id}`, secret: `sec-${id}` }), TEST_KEY_B64, 'user-token') : null;
	await db
		.prepare('INSERT INTO users (id, username, currency, token_enc, created_at) VALUES (?, ?, ?, ?, ?)')
		.bind(id, `u${id}`, currency, tokenEnc, ago(30))
		.run();
}

async function addRelease(id: number, enrichedAt: string | null = null) {
	await db
		.prepare(
			`INSERT OR IGNORE INTO releases (id, title, artist, format, format_text, genres, styles, search_text, enriched_at)
			 VALUES (?, ?, 'Artist', 'Vinyl', 'Vinyl, LP', '[]', '[]', 'keep-me', ?)`
		)
		.bind(id, `Title ${id}`, enrichedAt)
		.run();
}

const owns = (userId: number, releaseId: number) =>
	db
		.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (?, ?, ?, 1, ?)')
		.bind(userId, releaseId * 100 + userId, releaseId, ago(5))
		.run();
const wants = (userId: number, releaseId: number) =>
	db.prepare('INSERT INTO wants (user_id, release_id, date_added) VALUES (?, ?, ?)').bind(userId, releaseId, ago(5)).run();
const price = (releaseId: number, currency: string, checkedAt: string) =>
	db
		.prepare('INSERT INTO release_prices (release_id, currency, lowest_price, num_for_sale, checked_at) VALUES (?, ?, 1, 1, ?)')
		.bind(releaseId, currency, checkedAt)
		.run();
const snapshot = (releaseId: number, currency: string, day: string) =>
	db
		.prepare('INSERT INTO price_snapshots (release_id, currency, day, lowest_price, num_for_sale) VALUES (?, ?, ?, 1, 1)')
		.bind(releaseId, currency, day)
		.run();

const count = async (sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<{ n: number }>())!.n;
const enrichedCount = () => count('SELECT COUNT(*) AS n FROM releases WHERE enriched_at IS NOT NULL');

beforeAll(() => migrate(db));
beforeEach(async () => {
	await db.batch(
		['users', 'releases', 'release_prices', 'price_snapshots', 'collection_items', 'wants'].map((t) => db.prepare(`DELETE FROM ${t}`))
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
		expect(await count('SELECT COUNT(*) AS n FROM release_prices WHERE release_id = 2')).toBe(0);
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

	it("a want that already has today's snapshot is not fetched again", async () => {
		await addUser(1, 'BRL');
		await addRelease(1, ago(2));
		await wants(1, 1);
		await snapshot(1, 'BRL', TODAY);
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
		expect(await count("SELECT COUNT(*) AS n FROM price_snapshots WHERE release_id = 5 AND currency = 'BRL' AND day = ?", TODAY)).toBe(1);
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

	it('picks the lowest user id that has the release, with that user\'s currency', async () => {
		await addUser(3, 'EUR');
		await addUser(2, 'BRL');
		await addRelease(1);
		await owns(3, 1);
		await wants(2, 1);
		const f = fakeFetch();
		await run(f);
		expect(f.calls[0]).toMatchObject({ id: 1, token: 'tok-2', currency: 'BRL' });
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
		const snaps = await db.prepare('SELECT currency, lowest_price FROM price_snapshots WHERE release_id = 9 ORDER BY currency').all();
		expect(snaps.results).toEqual([
			{ currency: 'BRL', lowest_price: 100 },
			{ currency: 'EUR', lowest_price: 20 }
		]);
		const prices = await db.prepare('SELECT currency, lowest_price FROM release_prices WHERE release_id = 9 ORDER BY currency').all();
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
				db.prepare("INSERT INTO releases (id, title, artist, format, format_text, genres, styles) VALUES (?, 't', 'a', 'Vinyl', 'Vinyl', '[]', '[]')").bind(i)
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
		expect(f.calls.slice(0, 4).map((c) => c.token)).toEqual(['tok-1', 'tok-2', 'tok-1', 'tok-2']);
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
	const stats = { prepares: 0, maxBinds: 0 };
	const wrapped = new Proxy(db, {
		get(target, prop) {
			const v = Reflect.get(target, prop, target);
			if (prop === 'prepare') {
				return (sql: string) => {
					stats.prepares++;
					const stmt = target.prepare(sql);
					return new Proxy(stmt, {
						get(t, p) {
							const m = Reflect.get(t, p, t);
							if (p === 'bind') {
								return (...args: unknown[]) => {
									stats.maxBinds = Math.max(stats.maxBinds, args.length);
									return t.bind(...args);
								};
							}
							return typeof m === 'function' ? m.bind(t) : m;
						}
					});
				};
			}
			return typeof v === 'function' ? v.bind(target) : v;
		}
	});
	return { stats, db: wrapped };
}

describe('budget and logging', () => {
	it('uses at most 45 D1 statements at budget 40, each binding at most 100 parameters', async () => {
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
		expect(c.stats.prepares).toBeLessThanOrEqual(45);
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
		const mockEnv = { ...tickEnv, DISCOGS_MOCK: '1' };
		const r = await runTick(mockEnv, NOW);
		expect(r).toEqual({ enriched: 4, priced: 3, stoppedBy: 'empty' });
		const rows = await db.prepare('SELECT release_id, lowest_price, num_for_sale FROM release_prices ORDER BY release_id').all();
		expect(rows.results.map((x: any) => x.release_id)).toEqual([1002, 500001, 600002]);
		const generated = await db.prepare('SELECT country FROM releases WHERE id = 500001').first<{ country: string }>();
		expect(generated!.country).toBeTruthy();
		const fixture = await db.prepare('SELECT country FROM releases WHERE id = 1002').first<{ country: string }>();
		expect(fixture!.country).toBe('UK');
		// the same ids answer the same numbers on a second run
		await db.prepare('DELETE FROM release_prices').run();
		await db.prepare('UPDATE releases SET enriched_at = NULL WHERE id = 500001').run();
		await runTick(mockEnv, NOW);
		const again = await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE release_id = 500001').first();
		const first = rows.results.find((x: any) => x.release_id === 500001);
		expect(again).toEqual({ lowest_price: (first as any).lowest_price, num_for_sale: (first as any).num_for_sale });
	});
});
