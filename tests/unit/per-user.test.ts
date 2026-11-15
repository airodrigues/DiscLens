import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDashboardFacets } from '../../src/lib/server/db/facets';
import { getCollection, getWants } from '../../src/lib/server/db/library';
import { badgeUpdateStatement } from '../../src/lib/server/db/badge';
import { clearUserPrices } from '../../src/lib/server/db/sync';
import { deleteUser, upsertUser } from '../../src/lib/server/db/users';
import { loadDeals } from '../../src/lib/server/deals';
import { getLibrary, getMatchEntries } from '../../src/lib/server/dig';
import { migrate } from './helpers';

// Two users hold the same Discogs release (100) but their rows differ: title, country, price, history. Whatever one
// user's browser wrote must never show up for the other.
const db = env.DB;
const A = 9101;
const B = 9102;
const today = new Date().toISOString().slice(0, 10);
const now = new Date().toISOString();

const release = (user: number, title: string, country: string, genre: string) =>
	db
		.prepare(
			`INSERT INTO releases (user_id, id, master_id, title, artist, year, country, format, format_text, genres, styles, search_text)
			 VALUES (?, 100, 700, ?, 'Artist', 1970, ?, 'LP', 'Vinyl, LP', ?, '[]', ?)`
		)
		.bind(user, title, country, JSON.stringify([genre]), title.toLowerCase());

beforeAll(async () => {
	await migrate(db);
	const statements: D1PreparedStatement[] = [];
	for (const [id, name, cur] of [[A, 'a', 'USD'], [B, 'b', 'EUR']] as const)
		statements.push(db.prepare('INSERT INTO users (id, username, currency, created_at) VALUES (?, ?, ?, ?)').bind(id, name, cur, now));
	statements.push(
		release(A, 'Title of A', 'UK', 'Rock'),
		release(B, 'Title of B', 'Japan', 'Jazz'),
		db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (?, 1, 100, 1, '2026-01-01')").bind(A),
		db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (?, 1, 100, 1, '2026-01-01')").bind(B),
		db.prepare("INSERT INTO wants (user_id, release_id, date_added) VALUES (?, 100, '2026-01-01')").bind(A),
		db.prepare("INSERT INTO wants (user_id, release_id, date_added) VALUES (?, 100, '2026-01-01')").bind(B),
		db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 100, 11.11, 2, ?)').bind(A, now),
		db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 100, 99.99, 7, ?)').bind(B, now),
		db.prepare('INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) VALUES (?, 100, 1, ?)').bind(A, now)
	);
	// A has 10 days of history with a drop today; B has a different, flat history.
	for (let d = 0; d <= 10; d++) {
		statements.push(
			db.prepare("INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (?, 100, date('now', ?), ?, 5)").bind(A, `-${d} days`, d === 0 ? 11.11 : 20),
			db.prepare("INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (?, 100, date('now', ?), 99.99, 7)").bind(B, `-${d} days`)
		);
	}
	await db.batch(statements);
});

const count = async (sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<{ n: number }>())!.n;

describe('Discogs data is per user', () => {
	it('the dashboard facets of A show only A\'s release', async () => {
		const f = await getDashboardFacets(db, A, today);
		expect(f.total).toBe(1);
		expect(f.countries).toEqual([{ label: 'UK', n: 1 }]);
		expect(f.genres).toEqual([{ label: 'Rock', n: 1 }]);
		const g = await getDashboardFacets(db, B, today);
		expect(g.countries).toEqual([{ label: 'Japan', n: 1 }]);
		expect(g.genres).toEqual([{ label: 'Jazz', n: 1 }]);
	});

	it('the collection page of A never shows B\'s title', async () => {
		const page = await getCollection(db, A);
		expect(page.total).toBe(1);
		expect(page.items.map((i) => i.title)).toEqual(['Title of A']);
		expect(page.items[0].country).toBe('UK');
	});

	it('the wantlist of A carries A\'s price, not B\'s', async () => {
		const wants = await getWants(db, A);
		expect(wants.map((w) => [w.title, w.lowestPrice, w.numForSale])).toEqual([['Title of A', 11.11, 2]]);
		const other = await getWants(db, B);
		expect(other.map((w) => [w.title, w.lowestPrice, w.numForSale])).toEqual([['Title of B', 99.99, 7]]);
	});

	it('deals of A use A\'s snapshots and price only', async () => {
		const r = await loadDeals(db, { id: A, currency: 'USD' }, today);
		expect(r.wantCount).toBe(1);
		expect(r.deals.map((d) => [d.want.title, d.want.lowestPrice, d.reason])).toEqual([['Title of A', 11.11, 'drop']]);
		const flat = await loadDeals(db, { id: B, currency: 'EUR' }, today);
		expect(flat.deals).toEqual([]);
	});

	it('Garimpo match entries and the offline library of A show A\'s title only', async () => {
		const m = await getMatchEntries(db, A, [{ id: 100, masterId: 700 }]);
		expect(m.map((e) => e.title)).toEqual(['Title of A']);
		const lib = await getLibrary(db, A);
		expect(lib.map((e) => e.title)).toEqual(['Title of A']);
		const libB = await getLibrary(db, B);
		expect(libB.map((e) => e.title)).toEqual(['Title of B']);
	});

	it('the badge of A counts A\'s genres only', async () => {
		await db.batch([badgeUpdateStatement(db, A), badgeUpdateStatement(db, B)]);
		const row = async (id: number) => db.prepare('SELECT badge_total FROM users WHERE id = ?').bind(id).first<{ badge_total: number | null }>();
		// one item each, far below the minimum: the badge stays empty for both, and neither query read the other's rows
		expect((await row(A))!.badge_total).toBeNull();
		expect((await row(B))!.badge_total).toBeNull();
	});

	it('deleting B removes only B\'s rows', async () => {
		await db.batch([
			db.prepare('INSERT INTO users (id, username, currency, created_at) VALUES (9103, ?, ?, ?)').bind('c', 'USD', now),
			release(9103, 'Title of C', 'US', 'Pop'),
			db.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (9103, 100, 1, 1, ?)").bind(now)
		]);
		await db.prepare('PRAGMA foreign_keys = ON').run();
		await deleteUser(db, 9103);
		for (const t of ['releases', 'release_prices', 'price_snapshots', 'fetch_backoff'])
			expect(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = 9103`), t).toBe(0);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE user_id = ?', A)).toBe(1);
		expect(await count('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = ?', B)).toBe(1);
		await deleteUser(db, B);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE user_id = ?', B)).toBe(0);
		expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE user_id = ?', B)).toBe(0);
		expect(await count('SELECT COUNT(*) AS n FROM releases WHERE user_id = ?', A)).toBe(1);
		expect(await count('SELECT COUNT(*) AS n FROM price_snapshots WHERE user_id = ?', A)).toBe(11);
	});
});

describe('a currency change deletes that user\'s prices only', () => {
	const D = 9111;
	const E = 9112;
	beforeAll(async () => {
		const out: D1PreparedStatement[] = [];
		for (const id of [D, E]) {
			out.push(
				db.prepare('INSERT INTO users (id, username, currency, created_at) VALUES (?, ?, ?, ?)').bind(id, `u${id}`, 'USD', now),
				db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 5, 1, 1, ?)').bind(id, now),
				db.prepare("INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (?, 5, '2026-01-01', 1, 1)").bind(id),
				db.prepare('INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) VALUES (?, 6, 1, ?)').bind(id, now)
			);
		}
		await db.batch(out);
	});
	const rows = (id: number) =>
		count('SELECT (SELECT COUNT(*) FROM release_prices WHERE user_id = ?1) + (SELECT COUNT(*) FROM price_snapshots WHERE user_id = ?1) + (SELECT COUNT(*) FROM fetch_backoff WHERE user_id = ?1) AS n', id);

	it('clearUserPrices deletes the three tables of one user', async () => {
		expect(await rows(D)).toBe(3);
		await db.batch(clearUserPrices(db, D));
		expect(await rows(D)).toBe(0);
		expect(await rows(E)).toBe(3);
	});

	it('upsertUser with a new currency clears the prices, with the same currency it keeps them', async () => {
		await db.prepare('INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 5, 1, 1, ?)').bind(D, now).run();
		await upsertUser(db, { id: D, username: 'u', currency: 'USD', tokenEnc: 'x' });
		expect(await rows(D)).toBe(1);
		await upsertUser(db, { id: D, username: 'u', currency: 'BRL', tokenEnc: 'x' });
		expect(await rows(D)).toBe(0);
		expect(await rows(E)).toBe(3);
		expect((await db.prepare('SELECT currency FROM users WHERE id = ?').bind(D).first<{ currency: string }>())!.currency).toBe('BRL');
	});
});
