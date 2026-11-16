import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDashboardFacets } from '../../src/lib/server/db/facets';
import { applyWork, nextWork as nextWorkFull, MAX_IDLE_MS, STALE_PRICE_DAYS, WANT_DUE_MS, type WorkResult } from '../../src/lib/server/work';
import type { User } from '../../src/lib/types';
import { migrate } from './helpers';

const db = env.DB;
const nextWork = async (...a: Parameters<typeof nextWorkFull>) => (await nextWorkFull(...a)).tasks;
const NOW = new Date('2026-11-14T12:00:00.000Z');
const TODAY = '2026-11-14';
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const signer = async (path: string, query: Record<string, string | number>) => `https://signed.test${path}?c=${query.curr_abbr}`;
const U1: User = { id: 1, username: 'u1', currency: 'BRL', locale: 'pt' };
const U2: User = { id: 2, username: 'u2', currency: 'USD', locale: 'pt' };

async function addUser(u: User) {
	await db.prepare('INSERT INTO users (id, username, currency, created_at) VALUES (?, ?, ?, ?)').bind(u.id, u.username, u.currency, iso(-30 * 86_400_000)).run();
}
async function release(userId: number, id: number, enrichedAt: string | null = null) {
	await db
		.prepare(
			`INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text, enriched_at)
			 VALUES (?, ?, ?, 'A', 'LP', 'Vinyl', '[]', '[]', 'x', ?)`
		)
		.bind(userId, id, `T${id}`, enrichedAt)
		.run();
}
const own = async (userId: number, id: number, enrichedAt: string | null = iso(-HOUR)) => {
	await release(userId, id, enrichedAt);
	await db.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (?, ?, ?, 1, ?)').bind(userId, id * 10 + userId, id, iso(-HOUR)).run();
};
const want = async (userId: number, id: number, enrichedAt: string | null = iso(-HOUR)) => {
	await release(userId, id, enrichedAt);
	await db.prepare('INSERT INTO wants (user_id, release_id, date_added) VALUES (?, ?, ?)').bind(userId, id, iso(-HOUR)).run();
};
const setPrice = (userId: number, id: number, checkedAt: string) =>
	db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, ?, 1, 1, ?)').bind(userId, id, checkedAt).run();
const backoff = (userId: number, id: number, retryAfter: string, n = 1) =>
	db.prepare('INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) VALUES (?, ?, ?, ?)').bind(userId, id, n, retryAfter).run();
const ok = (id: number, extra: Record<string, unknown> = {}) => ({ id, country: 'Brazil', lowest_price: 12.5, num_for_sale: 3, ...extra });
const result = (kind: WorkResult['kind'], releaseId: number, body: unknown, status = 200, currency = 'BRL'): WorkResult => ({ kind, releaseId, status, body, currency });
const count = async (table: string, userId = 1) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).bind(userId).first<{ n: number }>())!.n;

/** The test database, counting db.batch() calls and any single query run outside a batch. */
function counted() {
	const tally = { batches: 0, singles: 0 };
	const wrap = (stmt: D1PreparedStatement) =>
		new Proxy(stmt, {
			get(st, sp) {
				const m = Reflect.get(st, sp, st);
				if (sp === 'all' || sp === 'first' || sp === 'run' || sp === 'raw') return (...x: unknown[]) => (tally.singles++, m.apply(st, x));
				if (sp === 'bind') return (...x: unknown[]) => wrap(m.apply(st, x));
				return typeof m === 'function' ? m.bind(st) : m;
			}
		});
	const proxy = new Proxy(db, {
		get(t, p) {
			const v = Reflect.get(t, p, t);
			if (p === 'batch') return (...a: unknown[]) => (tally.batches++, (v as (...x: unknown[]) => unknown).apply(t, a));
			if (p === 'prepare') return (...a: unknown[]) => wrap((v as (...x: unknown[]) => D1PreparedStatement).apply(t, a));
			return typeof v === 'function' ? v.bind(t) : v;
		}
	});
	return { db: proxy as D1Database, tally };
}

beforeAll(() => migrate(db));
beforeEach(async () => {
	await db.batch(['users', 'releases', 'release_prices', 'price_snapshots', 'collection_items', 'wants', 'fetch_backoff'].map((t) => db.prepare(`DELETE FROM ${t}`)));
	await addUser(U1);
	await addUser(U2);
});

describe('the pending countries of the dashboard', () => {
	it('does not count releases in an active backoff (the worker skips them, so they would stick the progress line), but counts them again once due', async () => {
		await own(1, 1, null);
		await own(1, 2, null);
		await own(1, 3, null);
		await backoff(1, 2, iso(HOUR));
		await backoff(1, 3, iso(-HOUR)); // over: due again
		const f = await getDashboardFacets(db, 1, TODAY, undefined, NOW);
		expect(f.unknownCountry).toBe(3);
		expect(f.pendingCountry).toBe(2);
	});
});

describe('nextWork', () => {
	it('orders P1 enrich > P2 want price > P3 never priced > P4 stale price', async () => {
		await own(1, 40); // P4: stale price
		await setPrice(1, 40, iso(-(STALE_PRICE_DAYS + 1) * 86_400_000));
		await own(1, 30); // P3: never priced
		await want(1, 20); // P2: want without price
		await own(1, 10, null); // P1: not enriched
		const tasks = await nextWork(db, U1, signer, 5, NOW);
		expect(tasks.map((t) => [t.kind, t.releaseId])).toEqual([['enrich', 10], ['price', 20], ['price', 30], ['price', 40]]);
		expect(tasks[0]).toMatchObject({ url: 'https://signed.test/releases/10?c=BRL', currency: 'BRL' });
	});
	it('takes at most `limit` tasks and never the same release twice', async () => {
		for (let i = 1; i <= 8; i++) await want(1, i, null);
		const tasks = await nextWork(db, U1, signer, 5, NOW);
		expect(tasks).toHaveLength(5);
		expect(new Set(tasks.map((t) => t.releaseId)).size).toBe(5);
		expect(tasks.every((t) => t.kind === 'enrich')).toBe(true);
	});
	it('a want is due when its price is missing or older than 5 hours, not before', async () => {
		await want(1, 1);
		await setPrice(1, 1, iso(-WANT_DUE_MS + HOUR)); // 4 h old: fresh enough
		await want(1, 2);
		await setPrice(1, 2, iso(-WANT_DUE_MS - 1000)); // just over 5 h
		expect((await nextWork(db, U1, signer, 5, NOW)).map((t) => t.releaseId)).toEqual([2]);
	});
	it('skips fetch_backoff rows whose retry_after is in the future, and takes them again once due', async () => {
		await want(1, 1);
		await backoff(1, 1, iso(HOUR));
		await want(1, 2);
		expect((await nextWork(db, U1, signer, 5, NOW)).map((t) => t.releaseId)).toEqual([2]);
		expect((await nextWork(db, U1, signer, 5, new Date(NOW.getTime() + 2 * HOUR))).map((t) => t.releaseId)).toEqual([1, 2]);
	});
	it('is empty when nothing is due, and ignores other users', async () => {
		await own(1, 1);
		await setPrice(1, 1, iso(-HOUR));
		await want(2, 9, null);
		expect(await nextWork(db, U1, signer, 5, NOW)).toEqual([]);
	});
	it('reads in at most three batches and one marker write (when to look at the wants again)', async () => {
		await own(1, 1, null);
		const c = counted();
		await nextWork(c.db, U1, signer, 5, NOW);
		expect(c.tally).toEqual({ batches: 3, singles: 1 });
	});
	it('a backlog of unenriched releases fills the batch from P1 alone: the P3/P4 collection scans never run', async () => {
		const stmts: string[] = [];
		await db.batch(
			Array.from({ length: 300 }, (_, i) => i + 1).flatMap((id) => [
				db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text) VALUES (1, ?, 't', 'a', 'LP', 'LP', '[]', '[]', 'x')").bind(id),
				db.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (1, ?, ?, 1, ?)').bind(id, id, iso(-HOUR))
			])
		);
		const spy = new Proxy(db, {
			get(t, p) {
				const v = Reflect.get(t, p, t);
				if (p === 'prepare') return (sql: string) => (stmts.push(sql), (v as (s: string) => D1PreparedStatement).call(t, sql));
				return typeof v === 'function' ? v.bind(t) : v;
			}
		}) as D1Database;
		const tasks = await nextWork(spy, U1, signer, 5, NOW);
		expect(tasks).toHaveLength(5);
		expect(tasks.every((t) => t.kind === 'enrich')).toBe(true);
		expect(stmts.some((q) => q.includes('DISTINCT'))).toBe(false);
		// the first call also records that no want is due; after that a round is P1, P2 and the marker: three statements
		stmts.length = 0;
		await nextWork(spy, U1, signer, 5, NOW);
		expect(stmts).toHaveLength(3);
		expect(stmts.some((q) => q.includes('DISTINCT'))).toBe(false);
	});
	it('five releases whose answers are bad do not block the queue: after the backoff the next call returns other work', async () => {
		for (let i = 1; i <= 7; i++) await want(1, i, null);
		const first = await nextWork(db, U1, signer, 5, NOW);
		expect(first.map((t) => t.releaseId)).toEqual([1, 2, 3, 4, 5]);
		await applyWork(
			db,
			U1,
			[
				result('enrich', 1, ok(99)), // another release's id
				result('enrich', 2, null), // no body
				result('enrich', 3, 'html'), // not JSON
				result('enrich', 4, ok(4), 202), // another 2xx
				result('enrich', 5, ok(5), 200, '') // no currency
			],
			NOW
		);
		expect((await nextWork(db, U1, signer, 5, NOW)).map((t) => t.releaseId)).toEqual([6, 7]);
	});
});

describe('nextWork idle', () => {
	it('answers when to ask again: the earliest want due time, a backoff end, never more than an hour away', async () => {
		await want(1, 1);
		await setPrice(1, 1, iso(-WANT_DUE_MS + 20 * 60_000)); // due in 20 minutes
		const a = await nextWorkFull(db, U1, signer, 5, NOW);
		expect(a.tasks).toEqual([]);
		expect(a.nextAt).toBe(iso(20 * 60_000));
		await backoff(1, 1, iso(7 * 60_000));
		expect((await nextWorkFull(db, U1, signer, 5, NOW)).nextAt).toBe(iso(7 * 60_000));
		await db.prepare('DELETE FROM fetch_backoff').run();
		await db.prepare('DELETE FROM release_prices').run();
		await setPrice(1, 1, iso(-HOUR / 2)); // due in 4.5 h: capped
		expect((await nextWorkFull(db, U1, signer, 5, NOW)).nextAt).toBe(iso(MAX_IDLE_MS));
	});
	it('an idle 2,000-item user: the first poll scans once, every later poll reads a handful of rows', async () => {
		const ids = Array.from({ length: 2000 }, (_, i) => i + 1);
		for (let i = 0; i < ids.length; i += 100) {
			await db.batch(
				ids.slice(i, i + 100).flatMap((id) => [
					db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text, enriched_at) VALUES (1, ?, 't', 'a', 'LP', 'LP', '[]', '[]', 'x', ?)").bind(id, iso(-HOUR)),
					db.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (1, ?, ?, 1, ?)').bind(id, id, iso(-HOUR)),
					db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (1, ?, 1, 1, ?)').bind(id, iso(-HOUR))
				])
			);
		}
		const rowsRead = async (at: Date) => {
			const reads = { n: 0 };
			const spy = new Proxy(db, {
				get(t, p) {
					const v = Reflect.get(t, p, t);
					if (p === 'batch')
						return async (...a: Parameters<D1Database['batch']>) => {
							const out = await t.batch(...a);
							for (const r of out) reads.n += (r.meta as { rows_read?: number }).rows_read ?? 0;
							return out;
						};
					if (p === 'prepare')
						return (sql: string) => {
							const st = (v as (s: string) => D1PreparedStatement).call(t, sql);
							return new Proxy(st, {
								get(x, q) {
									const m = Reflect.get(x, q, x);
									if (q === 'bind') return (...b: unknown[]) => new Proxy(m.apply(x, b), this);
									if (q === 'run')
										return async () => {
											const r = await m.apply(x);
											reads.n += (r.meta as { rows_read?: number }).rows_read ?? 0;
											return r;
										};
									return typeof m === 'function' ? m.bind(x) : m;
								}
							});
						};
					return typeof v === 'function' ? v.bind(t) : v;
				}
			}) as D1Database;
			const out = await nextWorkFull(spy, U1, signer, 5, at);
			expect(out.tasks).toEqual([]);
			return reads.n;
		};
		const firstPoll = await rowsRead(NOW);
		const second = await rowsRead(new Date(NOW.getTime() + 5 * 60_000));
		const third = await rowsRead(new Date(NOW.getTime() + 10 * 60_000));
		expect(firstPoll).toBeGreaterThan(2000); // one full scan
		expect(second).toBeLessThan(20);
		expect(third).toBeLessThan(20);
		// an hour later the scan runs once more; a finished sync (which clears the marker) lets it run at once
		expect(await rowsRead(new Date(NOW.getTime() + MAX_IDLE_MS + 1000))).toBeGreaterThan(2000);
		await db.prepare('UPDATE users SET work_scan_after = NULL WHERE id = 1').run();
		expect(await rowsRead(new Date(NOW.getTime() + MAX_IDLE_MS + 2000))).toBeGreaterThan(2000);
	});
	it('a never-priced release shows up even right after an empty scan once the marker is cleared', async () => {
		await own(1, 1);
		await setPrice(1, 1, iso(-HOUR));
		expect((await nextWorkFull(db, U1, signer, 5, NOW)).tasks).toEqual([]);
		await own(1, 2);
		expect((await nextWorkFull(db, U1, signer, 5, NOW)).tasks).toEqual([]); // inside the quiet hour
		await db.prepare('UPDATE users SET work_scan_after = NULL WHERE id = 1').run();
		expect((await nextWorkFull(db, U1, signer, 5, NOW)).tasks.map((t) => t.releaseId)).toEqual([2]);
	});
});

describe('applyWork', () => {
	it('enrich stores the country, enriched_at, the price and (for a want) the day snapshot', async () => {
		await want(1, 5, null);
		await expect(applyWork(db, U1, [result('enrich', 5, ok(5))], NOW)).resolves.toEqual({ applied: 1 });
		expect(await db.prepare('SELECT country, enriched_at FROM releases WHERE user_id = 1 AND id = 5').first()).toEqual({ country: 'Brazil', enriched_at: NOW.toISOString() });
		expect(await db.prepare('SELECT lowest_price, num_for_sale, checked_at FROM release_prices WHERE user_id = 1 AND release_id = 5').first()).toEqual({ lowest_price: 12.5, num_for_sale: 3, checked_at: NOW.toISOString() });
		expect(await db.prepare('SELECT day, lowest_price FROM price_snapshots WHERE user_id = 1 AND release_id = 5').first()).toEqual({ day: TODAY, lowest_price: 12.5 });
	});
	it('a collection-only release gets its price but no snapshot', async () => {
		await own(1, 6, null);
		await applyWork(db, U1, [result('enrich', 6, ok(6))], NOW);
		expect(await count('release_prices')).toBe(1);
		expect(await count('price_snapshots')).toBe(0);
	});
	it('a mismatched body id writes no data but starts a backoff (it must not come back at once)', async () => {
		await want(1, 5, null);
		const r = await applyWork(db, U1, [result('enrich', 5, ok(6))], NOW);
		expect(r.applied).toBe(1);
		expect(await count('release_prices')).toBe(0);
		expect(await count('price_snapshots')).toBe(0);
		expect(await db.prepare('SELECT fail_count, retry_after FROM fetch_backoff WHERE user_id = 1').first()).toEqual({ fail_count: 1, retry_after: iso(HOUR) });
		expect(await db.prepare('SELECT enriched_at FROM releases WHERE user_id = 1 AND id = 5').first()).toEqual({ enriched_at: null });
	});
	it('a body with only an id (no num_for_sale) does not overwrite the stored price and starts a backoff', async () => {
		await want(1, 5, iso(-HOUR));
		await setPrice(1, 5, iso(-6 * HOUR));
		for (const body of [{ id: 5 }, { id: 5, lowest_price: null }, { id: 5, num_for_sale: '3' }, { id: 5, num_for_sale: -1 }]) {
			await applyWork(db, U1, [result('price', 5, body)], NOW);
		}
		expect(await db.prepare('SELECT lowest_price, num_for_sale, checked_at FROM release_prices WHERE user_id = 1 AND release_id = 5').first()).toEqual({
			lowest_price: 1,
			num_for_sale: 1,
			checked_at: iso(-6 * HOUR)
		});
		expect((await db.prepare('SELECT fail_count FROM fetch_backoff WHERE user_id = 1 AND release_id = 5').first<{ fail_count: number }>())!.fail_count).toBe(4);
	});
	it('404 marks the release and records "no market data" so it is not fetched again', async () => {
		await want(1, 5, null);
		await applyWork(db, U1, [result('enrich', 5, null, 404)], NOW);
		expect(await db.prepare('SELECT enriched_at FROM releases WHERE user_id = 1 AND id = 5').first()).toEqual({ enriched_at: NOW.toISOString() });
		expect(await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE user_id = 1').first()).toEqual({ lowest_price: null, num_for_sale: 0 });
	});
	it('5xx / other 4xx start a backoff that doubles; success clears it; 0 and 429 write nothing', async () => {
		await want(1, 5);
		await applyWork(db, U1, [result('price', 5, null, 503)], NOW);
		expect(await db.prepare('SELECT fail_count, retry_after FROM fetch_backoff WHERE user_id = 1').first()).toEqual({ fail_count: 1, retry_after: iso(HOUR) });
		await applyWork(db, U1, [result('price', 5, null, 503)], NOW);
		expect(await db.prepare('SELECT fail_count, retry_after FROM fetch_backoff WHERE user_id = 1').first()).toEqual({ fail_count: 2, retry_after: iso(2 * HOUR) });
		await applyWork(db, U1, [result('price', 5, null, 0), result('price', 5, null, 429)], NOW);
		expect(await db.prepare('SELECT fail_count FROM fetch_backoff WHERE user_id = 1').first()).toEqual({ fail_count: 2 });
		await applyWork(db, U1, [result('price', 5, ok(5))], NOW);
		expect(await count('fetch_backoff')).toBe(0);
	});
	it('handles at most 5 results', async () => {
		for (let i = 1; i <= 7; i++) await want(1, i);
		const r = await applyWork(db, U1, Array.from({ length: 7 }, (_, i) => result('price', i + 1, ok(i + 1))), NOW);
		expect(r.applied).toBe(5);
		expect(await count('release_prices')).toBe(5);
	});
	describe('tracks', () => {
		const tracksOf = (id: number) => db.prepare('SELECT tracks_text AS t, tracks_at AS a FROM releases WHERE user_id = 1 AND id = ?').bind(id).first();
		it('enrich 200 with tracks stores text and tracks_at next to the country', async () => {
			await want(1, 5, null);
			await applyWork(db, U1, [result('enrich', 5, ok(5, { tracks: 'a\nb' }))], NOW);
			expect(await tracksOf(5)).toEqual({ t: 'a\nb', a: NOW.toISOString() });
			expect(await db.prepare('SELECT country FROM releases WHERE user_id = 1 AND id = 5').first()).toEqual({ country: 'Brazil' });
		});
		it('price 200 with tracks stores them; the same result again writes 0 rows to releases', async () => {
			await want(1, 5);
			await applyWork(db, U1, [result('price', 5, ok(5, { tracks: 'a\nb' }))], NOW);
			expect(await tracksOf(5)).toEqual({ t: 'a\nb', a: NOW.toISOString() });
			// rows written by the `UPDATE releases` of the second application: each batched statement's meta (prepare order = batch order)
			const sqls: string[] = [];
			let releasesWritten = -1;
			const spy = new Proxy(db, {
				get(t, p) {
					const v = Reflect.get(t, p, t) as (...x: unknown[]) => unknown;
					if (p === 'prepare') return (sql: string) => (sqls.push(sql), t.prepare(sql));
					if (p === 'batch') {
						return async (stmts: D1PreparedStatement[]) => {
							const out = await t.batch(stmts);
							releasesWritten = out.reduce((n, r, i) => n + (sqls[i]?.startsWith('UPDATE releases') ? ((r.meta as { rows_written?: number }).rows_written ?? 0) : 0), 0);
							return out;
						};
					}
					return typeof v === 'function' ? v.bind(t) : v;
				}
			}) as D1Database;
			await applyWork(spy, U1, [result('price', 5, ok(5, { tracks: 'a\nb' }))], new Date(NOW.getTime() + HOUR));
			expect(sqls.some((q) => q.startsWith('UPDATE releases'))).toBe(true);
			expect(releasesWritten).toBe(0);
			expect(await tracksOf(5)).toEqual({ t: 'a\nb', a: NOW.toISOString() });
		});
		it('a changed tracks text on a price result is rewritten', async () => {
			await want(1, 5);
			await applyWork(db, U1, [result('price', 5, ok(5, { tracks: 'a' }))], NOW);
			await applyWork(db, U1, [result('price', 5, ok(5, { tracks: 'a\nb' }))], new Date(NOW.getTime() + HOUR));
			expect(await tracksOf(5)).toEqual({ t: 'a\nb', a: new Date(NOW.getTime() + HOUR).toISOString() });
		});
		it('a 200 without tracks (or with a non-string) leaves tracks_at NULL', async () => {
			await want(1, 5, null);
			await want(1, 6);
			await applyWork(db, U1, [result('enrich', 5, ok(5)), result('price', 6, ok(6)), result('price', 5, ok(5, { tracks: 42 }))], NOW);
			expect(await tracksOf(5)).toEqual({ t: null, a: null });
			expect(await tracksOf(6)).toEqual({ t: null, a: null });
		});
		it("tracks: '' is stored as an empty text with tracks_at set", async () => {
			await want(1, 5);
			await applyWork(db, U1, [result('price', 5, ok(5, { tracks: '' }))], NOW);
			expect(await tracksOf(5)).toEqual({ t: '', a: NOW.toISOString() });
		});
		it('404 and 410 set an empty text only where tracks were NULL', async () => {
			await want(1, 5);
			await want(1, 6);
			await want(1, 7);
			await db.prepare("UPDATE releases SET tracks_text = 'kept', tracks_at = ? WHERE user_id = 1 AND id = 7").bind(iso(-HOUR)).run();
			await applyWork(db, U1, [result('price', 5, null, 404), result('price', 6, null, 410), result('price', 7, null, 404)], NOW);
			expect(await tracksOf(5)).toEqual({ t: '', a: NOW.toISOString() });
			expect(await tracksOf(6)).toEqual({ t: '', a: NOW.toISOString() });
			expect(await tracksOf(7)).toEqual({ t: 'kept', a: iso(-HOUR) });
		});
		it('still one db.batch with tracks', async () => {
			await want(1, 1);
			const c = counted();
			await applyWork(c.db, U1, [result('price', 1, ok(1, { tracks: 'x' }))], NOW);
			expect(c.tally).toEqual({ batches: 1, singles: 0 });
		});
	});
	it('uses a single db.batch and no other query', async () => {
		await want(1, 1);
		await want(1, 2);
		const c = counted();
		await applyWork(c.db, U1, [result('price', 1, ok(1)), result('price', 2, ok(2))], NOW);
		expect(c.tally).toEqual({ batches: 1, singles: 0 });
	});
});

/** The test database, summing `meta.rows_read` of everything it runs (what D1 bills). */
function measured() {
	const reads = { n: 0 };
	const add = (r: { meta?: unknown }) => void (reads.n += (r.meta as { rows_read?: number } | undefined)?.rows_read ?? 0);
	const wrap = (stmt: D1PreparedStatement): D1PreparedStatement =>
		new Proxy(stmt, {
			get(st, sp) {
				const m = Reflect.get(st, sp, st);
				if (sp === 'bind') return (...x: unknown[]) => wrap(m.apply(st, x));
				if (sp === 'run' || sp === 'all') return async (...x: unknown[]) => { const r = await m.apply(st, x); add(r); return r; };
				if (sp === 'first') return async (...x: unknown[]) => { const r = await st.all(); add(r); return (r.results[0] as unknown) ?? null; };
				return typeof m === 'function' ? m.bind(st) : m;
			}
		});
	const proxy = new Proxy(db, {
		get(t, p) {
			const v = Reflect.get(t, p, t);
			if (p === 'batch')
				return async (stmts: D1PreparedStatement[]) => {
					const out = await t.batch(stmts);
					out.forEach(add);
					return out;
				};
			if (p === 'prepare') return (sql: string) => wrap((v as (s: string) => D1PreparedStatement).call(t, sql));
			return typeof v === 'function' ? v.bind(t) : v;
		}
	});
	return { db: proxy as D1Database, reads };
}

async function seedBacklog(releases: number, wants: number, wantPrice: string | null) {
	const ins: D1PreparedStatement[] = [];
	const flush = async () => void (ins.length && (await db.batch(ins.splice(0))));
	const rel = (id: number, enrichedAt: string | null) =>
		db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text, enriched_at) VALUES (1, ?, 't', 'a', 'LP', 'LP', '[]', '[]', 'x', ?)").bind(id, enrichedAt);
	for (let id = 1; id <= releases; id++) {
		ins.push(rel(id, null), db.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (1, ?, ?, 1, ?)').bind(id, id, iso(-HOUR)));
		if (ins.length >= 100) await flush();
	}
	for (let i = 1; i <= wants; i++) {
		const id = 100_000 + i;
		ins.push(rel(id, iso(-HOUR)), db.prepare('INSERT INTO wants (user_id, release_id, date_added) VALUES (1, ?, ?)').bind(id, iso(-HOUR)));
		if (wantPrice) ins.push(db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (1, ?, 1, 1, ?)').bind(id, wantPrice));
		if (ins.length >= 100) await flush();
	}
	await flush();
}

/** The work loop as the browser runs it: ask, answer every task with a good release, repeat. Returns rows read per round. */
async function rounds(n: number, at: Date = NOW, answer = true): Promise<{ reads: number[]; kinds: string[][] }> {
	const reads: number[] = [];
	const kinds: string[][] = [];
	for (let i = 0; i < n; i++) {
		const m = measured();
		const out = await nextWorkFull(m.db, U1, signer, 5, at);
		reads.push(m.reads.n);
		kinds.push(out.tasks.map((t) => `${t.kind}:${t.releaseId}`));
		if (answer && out.tasks.length) await applyWork(db, U1, out.tasks.map((t) => result(t.kind, t.releaseId, ok(t.releaseId))), at);
	}
	return { reads, kinds };
}

describe('nextWork on a large backlog (rows read)', () => {
	// D1 bills rows read; the account has 5 M a day. A round must not re-read the backlog it already walked.
	// Bounds, with 100 wants: a round reads at most 350 rows (about 3 per due want plus the 5 tasks); a round that has to
	// look at the wants and finds none due (it also records when to look again, once) reads at most 500.
	const ROUND_BOUND = 350;
	const FIRST_BOUND = 500;
	it('P1 plan: the user enriched index, no temp b-tree sort', async () => {
		const { P1_SQL } = await import('../../src/lib/server/work');
		const plan = await db.prepare(`EXPLAIN QUERY PLAN ${P1_SQL}`).bind(1, iso(0), 5).all<{ detail: string }>();
		const text = plan.results.map((r) => r.detail).join('\n');
		expect(text).toContain('idx_releases_user_enriched');
		expect(text).not.toMatch(/TEMP B-TREE/);
	});
	it('PT plan uses the partial index; with 2,000 unenriched releases PT reads no rows', async () => {
		const { PT_SQL } = await import('../../src/lib/server/work');
		const plan = await db.prepare(`EXPLAIN QUERY PLAN ${PT_SQL}`).bind(1, iso(0), 5).all<{ detail: string }>();
		expect(plan.results.map((r) => r.detail).join('\n')).toContain('idx_releases_tracks_todo');
		await seedBacklog(2000, 0, null);
		const m = measured();
		const pt = await m.db.prepare(PT_SQL).bind(1, iso(0), 5).all();
		expect(pt.results).toHaveLength(0);
		expect(m.reads.n).toBeLessThanOrEqual(5);
	});
	it('2,000 enriched releases with NULL tracks: a PT round reads about limit rows', async () => {
		const { PT_SQL } = await import('../../src/lib/server/work');
		const ins: D1PreparedStatement[] = [];
		for (let id = 1; id <= 2000; id++) {
			ins.push(
				db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text, enriched_at) VALUES (1, ?, 't', 'a', 'LP', 'LP', '[]', '[]', 'x', ?)").bind(id, iso(-HOUR)),
				db.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (1, ?, ?, 1, ?)').bind(id, id, iso(-HOUR)),
				db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (1, ?, 1, 1, ?)').bind(id, iso(-HOUR))
			);
			if (ins.length >= 99) await db.batch(ins.splice(0));
		}
		await db.batch(ins.splice(0));
		const m = measured();
		const pt = await m.db.prepare(PT_SQL).bind(1, iso(0), 5).all();
		expect(pt.results).toHaveLength(5);
		expect(m.reads.n).toBeLessThanOrEqual(60);
		const m2 = measured();
		const out = await nextWorkFull(m2.db, U1, signer, 5, NOW, true);
		expect(out.tasks).toHaveLength(5);
		console.log('rows read, one PT round:', m2.reads.n);
		expect(m2.reads.n).toBeLessThanOrEqual(120);
	});
	it('2,000 unenriched releases and 100 fresh wants:the first round reads at most 500 rows, every later one a handful', async () => {
		await seedBacklog(2000, 100, iso(-HOUR));
		const { reads } = await rounds(30);
		console.log('rows read per round (backlog, fresh wants):', reads.join(','));
		expect(reads[0]).toBeLessThanOrEqual(FIRST_BOUND);
		expect(Math.max(...reads.slice(1))).toBeLessThanOrEqual(50);
		// the wants are not looked at again until the earliest one is due again
		await db.prepare('UPDATE users SET work_p2_after = NULL').run();
		await db.prepare('UPDATE release_prices SET checked_at = ?').bind(iso(-6 * HOUR)).run();
		const m = measured();
		const out = await nextWorkFull(m.db, U1, signer, 5, NOW);
		expect(out.tasks.some((t) => t.releaseId > 100_000)).toBe(true);
	});
	it('2,000 unenriched releases and 100 due wants: reads stay bounded and the wants are still served during the backlog', async () => {
		await seedBacklog(2000, 100, iso(-6 * HOUR));
		const { reads, kinds } = await rounds(30);
		console.log('rows read per round (backlog, due wants):', reads.join(','));
		expect(Math.max(...reads)).toBeLessThanOrEqual(ROUND_BOUND);
		const wantsServed = kinds.flat().filter((k) => k.startsWith('price:1000')).length;
		expect(wantsServed).toBeGreaterThanOrEqual(25); // one slot per round
	});
	it('2,000 enriched, never priced: the P3 scan resumes after the last handed-out id', async () => {
		await seedBacklog(0, 0, null);
		const ins: D1PreparedStatement[] = [];
		for (let id = 1; id <= 2000; id++) {
			ins.push(
				db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text, enriched_at) VALUES (1, ?, 't', 'a', 'LP', 'LP', '[]', '[]', 'x', ?)").bind(id, iso(-HOUR)),
				db.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (1, ?, ?, 1, ?)').bind(id, id, iso(-HOUR))
			);
			if (ins.length >= 100) await db.batch(ins.splice(0));
		}
		const { reads, kinds } = await rounds(300);
		console.log('rows read per round (P3), first/mid/last:', reads[0], reads[150], reads[299]);
		expect(kinds[0]).toEqual(['price:1', 'price:2', 'price:3', 'price:4', 'price:5']);
		expect(kinds[1][0]).toBe('price:6');
		expect(Math.max(...reads)).toBeLessThanOrEqual(ROUND_BOUND);
	});
});

describe('nextWork tracks (PT)', () => {
	const run = async (withTracks: boolean, limit = 5) => (await nextWorkFull(db, U1, signer, limit, NOW, withTracks)).tasks.map((t) => `${t.kind}:${t.releaseId}`);
	it('hands out an enriched release without tracks as a price task, after due wants and before never-priced ones', async () => {
		await want(1, 1); // due want
		await setPrice(1, 1, iso(-6 * HOUR));
		await own(1, 2); // P3: never priced
		await own(1, 3);
		await setPrice(1, 3, iso(-HOUR));
		await db.prepare('UPDATE releases SET tracks_at = ? WHERE user_id = 1 AND id IN (1, 2)').bind(iso(-HOUR)).run(); // only 3 needs tracks
		expect(await run(true)).toEqual(['price:1', 'price:3', 'price:2']);
		const t = (await nextWorkFull(db, U1, signer, 5, NOW, true)).tasks.find((x) => x.releaseId === 3)!;
		expect(t.copies).toBeUndefined();
	});
	it('never displaces P1 enrich tasks', async () => {
		for (let i = 1; i <= 5; i++) await own(1, i, null);
		await own(1, 9);
		expect(await run(true)).toEqual(['enrich:1', 'enrich:2', 'enrich:3', 'enrich:4', 'enrich:5']);
	});
	it('skips a release in active backoff and one whose tracks_at is set', async () => {
		for (const id of [1, 2, 3]) {
			await own(1, id);
			await setPrice(1, id, iso(-HOUR));
		}
		await backoff(1, 1, iso(HOUR));
		await db.prepare('UPDATE releases SET tracks_at = ? WHERE user_id = 1 AND id = 2').bind(iso(-HOUR)).run();
		expect(await run(true)).toEqual(['price:3']);
	});
	it('runs even when work_scan_after is in the future', async () => {
		await own(1, 1);
		await setPrice(1, 1, iso(-HOUR));
		await db.prepare('UPDATE users SET work_scan_after = ? WHERE id = 1').bind(iso(HOUR)).run();
		expect(await run(true)).toEqual(['price:1']);
	});
	it('never hands out PT tasks when withTracks is false (an old client)', async () => {
		await own(1, 1);
		await setPrice(1, 1, iso(-HOUR));
		expect(await run(false)).toEqual([]);
		expect((await nextWorkFull(db, U1, signer, 5, NOW)).tasks).toEqual([]);
	});
	it('does not hand out the releases of another user', async () => {
		await own(2, 1);
		await setPrice(2, 1, iso(-HOUR));
		expect(await run(true)).toEqual([]);
	});
});

describe('nextWork cursors', () => {
	it('P3 wraps to the start once the end is reached, so releases whose answer never came are offered again', async () => {
		for (let id = 1; id <= 8; id++) await own(1, id);
		const first = await nextWork(db, U1, signer, 5, NOW);
		expect(first.map((t) => t.releaseId)).toEqual([1, 2, 3, 4, 5]);
		await applyWork(db, U1, first.filter((t) => t.releaseId !== 2).map((t) => result(t.kind, t.releaseId, ok(t.releaseId))), NOW); // 2 never answered
		const second = await nextWork(db, U1, signer, 5, NOW);
		expect(second.map((t) => t.releaseId)).toEqual([6, 7, 8]);
		await applyWork(db, U1, second.map((t) => result(t.kind, t.releaseId, ok(t.releaseId))), NOW);
		expect((await nextWork(db, U1, signer, 5, NOW)).map((t) => t.releaseId)).toEqual([2]); // the cursor wrapped
	});
	it('a finished sync and a currency change clear the cursors', async () => {
		const { clearUserPrices } = await import('../../src/lib/server/db/sync');
		await db.prepare("UPDATE users SET work_p3_after = 77, work_p2_after = '2099-01-01T00:00:00.000Z', work_scan_after = '2099-01-01T00:00:00.000Z' WHERE id = 1").run();
		await db.batch(clearUserPrices(db, 1));
		expect(await db.prepare('SELECT work_p3_after AS a, work_p2_after AS b, work_scan_after AS c FROM users WHERE id = 1').first()).toEqual({ a: 0, b: null, c: null });
	});
	it('a due want is not hidden by the marker once it is cleared (new wants arrive with a sync)', async () => {
		expect(await nextWork(db, U1, signer, 5, NOW)).toEqual([]); // no wants: marker set
		await want(1, 9);
		expect(await nextWork(db, U1, signer, 5, NOW)).toEqual([]);
		await db.prepare('UPDATE users SET work_p2_after = NULL WHERE id = 1').run();
		expect((await nextWork(db, U1, signer, 5, NOW)).map((t) => t.releaseId)).toEqual([9]);
	});
});
