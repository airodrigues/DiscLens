import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../../seed/dev.sql?raw';
import { loadCollectionPage } from '../../src/lib/server/collection-page';
import { countingDb } from './counting-db';
import { migrate } from './helpers';
import { referenceCollectionPage } from './reference-collection';

const db = env.DB;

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

beforeAll(async () => {
	await migrate(db);
	await db.batch(statements(seed).map((s) => db.prepare(s)));
});

const queries = [
	'',
	'genre=Jazz',
	'format=LP',
	'format=CD&decade=1990',
	'decade=1970',
	'folder=2',
	'folder=999',
	'q=mare',
	'q=MAR%C3%89&format=LP',
	'page=2',
	'page=3',
	'page=99',
	'folder=abc&decade=1975&format=Nope'
];

describe('collection page: SQL filter menus equal the old whole-collection ones', () => {
	for (const id of [1, 2, 3]) {
		for (const qs of queries) {
			it(`user ${id} ?${qs}`, async () => {
				const sp = new URLSearchParams(qs);
				const now = await loadCollectionPage(db, { id }, sp);
				const old = await referenceCollectionPage(db, { id }, sp);
				expect(now).toEqual(old);
			});
		}
	}
});

describe('collection page: D1 round trips and rows', () => {
	it('seed user 3 (130 items), page 1: one round trip, rows bounded by the page and the menus', async () => {
		const c = countingDb(db);
		const r = await loadCollectionPage(c.db, { id: 3 }, new URLSearchParams());
		expect(r.items).toHaveLength(60);
		expect(c.stats.trips).toBe(1);
		// folders + 60 items + total + total-all + formats + decades + genres: nowhere near 130 x 2 rows of the old path
		expect(c.stats.rows).toBeLessThanOrEqual(60 + 1 + 1 + 20 + 7 + 15 + 40);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(10);
	});

	it('an out-of-range page costs one more round trip, an unknown folder one more', async () => {
		const c = countingDb(db);
		await loadCollectionPage(c.db, { id: 3 }, new URLSearchParams('page=99'));
		expect(c.stats.trips).toBe(2);
		const d = countingDb(db);
		await loadCollectionPage(d.db, { id: 3 }, new URLSearchParams('folder=999'));
		expect(d.stats.trips).toBe(2);
	});
});
