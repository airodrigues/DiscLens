import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import migration from '../../migrations/0001_init.sql?raw';
import migration2 from '../../migrations/0002_search_text.sql?raw';
import migration10 from '../../migrations/0010_badge.sql?raw';
import seed from '../../seed/dev.sql?raw';
import {
	getCollection,
	getCollectionValue,
	getFolders,
	getRandomItem,
	getWants
} from '../../src/lib/server/db/library';
import { getPriceHistory } from './reference-deals';
import { getAllCollection } from './reference-stats';
import { getUserById } from '../../src/lib/server/db/users';

const db = env.DB;

// Both files end every statement with ';' at end of line; '--' lines are comments.
function statements(sql: string): string[] {
	return sql
		.replaceAll('\r', '')
		.split(/;[ \t]*\n/)
		.map((s) =>
			s
				.split('\n')
				.filter((l) => !l.trim().startsWith('--'))
				.join('\n')
				.trim()
		)
		.filter(Boolean);
}
const run = (sql: string) => db.batch(statements(sql).map((s) => db.prepare(s)));

beforeAll(async () => {
	await run(migration);
	await run(migration2);
	await run(migration10); // the seed fills users.badge_seen_genre
	await run(seed);
});

const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);

describe('collection', () => {
	it('returns all 60 demo items on one page', async () => {
		const r = await getCollection(db, 1);
		expect(r.total).toBe(60);
		expect(r.items).toHaveLength(60);
	});

	it('maps rows to CollectionItem', async () => {
		const { items } = await getCollection(db, 1);
		const it = items[0];
		expect(typeof it.instanceId).toBe('number');
		expect(Array.isArray(it.genres)).toBe(true);
		expect(Array.isArray(it.styles)).toBe(true);
		expect(it.dateAdded).toMatch(/^\d{4}-\d{2}-\d{2}T/);
	});

	it('orders by artist then title', async () => {
		const { items } = await getCollection(db, 1);
		const keys = items.map((i) => `${i.artist.toLowerCase()}\u0000${i.title.toLowerCase()}`);
		expect(keys).toEqual([...keys].sort());
	});

	it('page 2 is empty but keeps the total', async () => {
		const r = await getCollection(db, 1, { page: 2 });
		expect(r.items).toHaveLength(0);
		expect(r.total).toBe(60);
	});

	it('paginates the 130-item user by 60', async () => {
		expect((await getCollection(db, 3, { page: 1 })).items).toHaveLength(60);
		expect((await getCollection(db, 3, { page: 2 })).items).toHaveLength(60);
		const p3 = await getCollection(db, 3, { page: 3 });
		expect(p3.items).toHaveLength(10);
		expect(p3.total).toBe(130);
		expect(await getAllCollection(db, 3)).toHaveLength(130);
	});

	it('decade 1970 means 1970-1979', async () => {
		const r = await getCollection(db, 1, { decade: 1970 });
		expect(r.total).toBeGreaterThan(0);
		for (const i of r.items) {
			expect(i.year).toBeGreaterThanOrEqual(1970);
			expect(i.year).toBeLessThanOrEqual(1979);
		}
	});

	it('q matches title or artist, case-insensitive', async () => {
		const byTitle = await getCollection(db, 1, { q: 'MIDNIGHT' });
		expect(byTitle.total).toBeGreaterThanOrEqual(1);
		expect(byTitle.items.every((i) => /midnight/i.test(i.title + i.artist))).toBe(true);
		const byArtist = await getCollection(db, 1, { q: 'blue ferries' });
		expect(byArtist.total).toBeGreaterThanOrEqual(1);
		expect(byArtist.items.every((i) => i.artist === 'The Blue Ferries')).toBe(true);
	});

	it('q is accent- and case-insensitive', async () => {
		const plain = await getCollection(db, 1, { q: 'mare' });
		expect(plain.total).toBeGreaterThan(0);
		expect(plain.items.every((i) => i.artist === 'Grupo Maré')).toBe(true);
		const accented = await getCollection(db, 1, { q: 'MARÉ' });
		expect(accented.total).toBe(plain.total);
	});

	it('q requires every term to match (AND)', async () => {
		const one = await getCollection(db, 1, { q: 'mare' });
		const both = await getCollection(db, 1, { q: 'mare zzzz' });
		expect(both.total).toBe(0);
		expect(one.total).toBeGreaterThan(0);
		const t = one.items[0].title.split(' ')[0];
		expect((await getCollection(db, 1, { q: `${t} mare` })).total).toBeGreaterThan(0);
	});

	it('page is sanitised to a positive integer', async () => {
		const first = await getCollection(db, 1);
		for (const page of [Number.NaN, 0, -3, 1.5, Number.POSITIVE_INFINITY]) {
			const r = await getCollection(db, 1, { page });
			expect(r.items.map((i) => i.instanceId)).toEqual(first.items.map((i) => i.instanceId));
		}
	});

	it('q treats LIKE wildcards literally', async () => {
		expect((await getCollection(db, 1, { q: '%' })).total).toBe(0);
		expect((await getCollection(db, 1, { q: '_' })).total).toBe(0);
	});

	it('filters by format, folder and genre and combines filters', async () => {
		const lp = await getCollection(db, 1, { format: 'LP' });
		expect(lp.total).toBeGreaterThan(0);
		expect(lp.items.every((i) => i.format === 'LP')).toBe(true);
		const f2 = await getCollection(db, 1, { folderId: 2 });
		expect(f2.total).toBe(20);
		expect(f2.items.every((i) => i.folderId === 2)).toBe(true);
		const jazz = await getCollection(db, 1, { genre: 'Jazz' });
		expect(jazz.total).toBeGreaterThan(0);
		expect(jazz.items.every((i) => i.genres.includes('Jazz'))).toBe(true);
		const both = await getCollection(db, 1, { format: 'CD', decade: 1990 });
		expect(both.items.every((i) => i.format === 'CD' && i.year! >= 1990 && i.year! < 2000)).toBe(true);
	});

	it('seed covers every decade, every format and the edge cases', async () => {
		const all = await getAllCollection(db, 1);
		expect(all).toHaveLength(60);
		const decades = new Set(all.filter((i) => i.year).map((i) => Math.floor(i.year! / 10) * 10));
		expect([...decades].sort()).toEqual([1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020]);
		expect(new Set(all.map((i) => i.format)).size).toBe(7);
		expect(all.filter((i) => i.year === null).length).toBeGreaterThanOrEqual(2);
		expect(all.filter((i) => i.country === null).length).toBeGreaterThanOrEqual(2);
		expect(all.some((i) => i.title.length === 180)).toBe(true);
		expect(all.some((i) => i.thumb === null && i.year === null)).toBe(true);
	});

	it('folders carry counts that match the items', async () => {
		const folders = await getFolders(db, 1);
		expect(folders).toHaveLength(3);
		expect(folders.reduce((n, f) => n + f.count, 0)).toBe(60);
		expect(await getFolders(db, 2)).toEqual([]);
	});

	it('random item: null for empty user, an item otherwise', async () => {
		expect(await getRandomItem(db, 2)).toBeNull();
		expect((await getRandomItem(db, 1))?.instanceId).toBeGreaterThan(0);
	});

	it('collection value', async () => {
		expect((await getCollectionValue(db, 1))?.median).toBe('R$ 86.400,00');
		expect(await getCollectionValue(db, 2)).toBeNull();
	});

	it('empty user has no collection', async () => {
		expect(await getCollection(db, 2)).toEqual({ items: [], total: 0 });
	});
});

describe('wants and prices', () => {
	it('returns 12 wants with current prices for the currency', async () => {
		const wants = await getWants(db, 1, 'BRL');
		expect(wants).toHaveLength(12);
		const w = wants.find((x) => x.id === 2001)!;
		expect(w.lowestPrice).toBe(82);
		expect(w.numForSale).toBe(5);
		const none = wants.find((x) => x.id === 2012)!;
		expect(none.lowestPrice).toBeNull();
		expect(none.numForSale).toBeNull();
		expect(wants.find((x) => x.id === 2007)!.lowestPrice).toBeNull();
		expect(wants.find((x) => x.id === 2007)!.numForSale).toBe(0);
	});

	it('other currency yields null prices', async () => {
		const wants = await getWants(db, 1, 'USD');
		expect(wants).toHaveLength(12);
		expect(wants.every((w) => w.lowestPrice === null && w.numForSale === null)).toBe(true);
	});

	it('price history: ordered, windowed, one key per requested id', async () => {
		const h = await getPriceHistory(db, [2001, 2005, 9999], 'BRL', daysAgo(29));
		expect(h.get(2001)).toHaveLength(30);
		expect(h.get(2001)!.at(-1)).toEqual({ day: today, lowestPrice: 82, numForSale: 5 });
		const days = h.get(2001)!.map((p) => p.day);
		expect(days).toEqual([...days].sort());
		expect(h.get(2005)).toEqual([]);
		expect(h.get(9999)).toEqual([]);
		const short = await getPriceHistory(db, [2001], 'BRL', daysAgo(6));
		expect(short.get(2001)).toHaveLength(7);
		expect((await getPriceHistory(db, [], 'BRL', daysAgo(6))).size).toBe(0);
	});

	it('price history handles more ids than D1 allows per statement', async () => {
				const h = await getPriceHistory(db, [2001, 2002, 2003, 2004, ...Array.from({ length: 200 }, (_, i) => 50_000 + i)], 'BRL', daysAgo(29));
		expect(h.get(2002)).toHaveLength(30);
		expect(h.size).toBe(204);
	});

	// Seed contract for the deal rule implemented in a later task.
	it('seed: exactly 2 of the 4 snapshotted wants satisfy the deal rule', async () => {
		const h = await getPriceHistory(db, [2001, 2002, 2003, 2004], 'BRL', daysAgo(30));
		const hits = [...h.entries()].filter(([, pts]) => {
			const t = pts.at(-1)!;
			const earlier = pts.slice(0, -1);
			if (t.day !== today) return false;
			const priced = earlier.filter((p) => p.lowestPrice !== null);
			const avg = priced.reduce((s, p) => s + p.lowestPrice!, 0) / (priced.length || 1);
			const drop = priced.length >= 7 && t.lowestPrice !== null && t.lowestPrice <= 0.9 * avg;
			const back = earlier.length > 0 && earlier.at(-1)!.numForSale === 0 && t.numForSale > 0;
			const lowest = pts.length >= 8 && t.lowestPrice !== null && priced.every((p) => t.lowestPrice! < p.lowestPrice!);
			return drop || back || lowest;
		});
		expect(hits.map(([id]) => id).sort()).toEqual([2001, 2002]);
		const all = await db.prepare('SELECT DISTINCT release_id FROM price_snapshots').all<{ release_id: number }>();
		expect(all.results).toHaveLength(4);
	});
});

describe('users', () => {
	it('loads seeded users and returns null for unknown ids', async () => {
		expect(await getUserById(db, 1)).toEqual({ id: 1, username: 'demo', currency: 'BRL', locale: 'pt' });
		expect((await getUserById(db, 2))?.username).toBe('empty');
		expect((await getUserById(db, 3))?.currency).toBe('USD');
		expect(await getUserById(db, 99)).toBeNull();
	});
});
