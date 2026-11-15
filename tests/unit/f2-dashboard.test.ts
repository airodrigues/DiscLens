import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../../seed/dev.sql?raw';
import { getCollectionValue } from '../../src/lib/server/db/library';
import { loadDashboard } from '../../src/lib/server/dashboard';
import { countingDb } from './counting-db';
import { migrate } from './helpers';
import { referenceLoadDeals } from './reference-deals';
import { byCountry, byDecade, byFormat, byGenre, getAllCollection } from './reference-stats';

const db = env.DB;
const today = new Date().toISOString().slice(0, 10);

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

/**
 * User 11 owns releases with every odd shape the old JS code tolerated: no year, year 0, an empty country, a genre
 * repeated in its array, an empty array, a non-string genre, malformed JSON, a JSON object instead of an array, and
 * the same release owned twice (two instances count twice).
 */
async function craft() {
	const rows: Array<[number, number | null, string | null, string, string]> = [
		[11001, 1969, 'UK', 'LP', '["Rock","Rock","Pop"]'],
		[11002, null, null, '12"', '[]'],
		[11003, 0, '', 'CD', '["Jazz", 5, null]'],
		[11004, 1971, 'US', 'LP', 'not json'],
		[11005, 1999, 'UK', '7"', '{"a":"b"}'],
		[11006, 1981, 'Germany', 'Cassette', '["Rock"]'],
		[11007, 2024, 'Brazil', 'Other', '["Électronique","Rock"]'],
		[11008, 1900, 'Japan', 'LP', '["Jazz"]']
	];
	const out: D1PreparedStatement[] = [db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (11, 'odd', 'BRL', '2026-01-01')")];
	for (const [id, year, country, format, genres] of rows) {
		out.push(
			db
				.prepare("INSERT INTO releases (id, title, artist, year, country, format, format_text, genres, styles, search_text) VALUES (?, ?, 'A', ?, ?, ?, ?, ?, '[]', 'x')")
				.bind(id, `T${id}`, year, country, format, format, genres)
		);
	}
	let inst = 1;
	for (const [id] of [...rows, rows[0]]) {
		out.push(db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (11, ?, ?, 1, '2026-01-01T00:00:00Z')").bind(inst++, id));
	}
	// User 12: equal counts, so the order is the tie-break (plain code-unit order: uppercase before lowercase, accents last).
	out.push(db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (12, 'ties', 'BRL', '2026-01-01')"));
	['b', 'Z', 'a', 'Á', 'z'].forEach((g, i) => {
		out.push(
			db
				.prepare("INSERT INTO releases (id, title, artist, year, country, format, format_text, genres, styles, search_text) VALUES (?, 'T', 'A', 1980, ?, 'LP', 'LP', ?, '[]', 'x')")
				.bind(12001 + i, g, JSON.stringify([g])),
			db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (12, ?, ?, 1, '2026-01-01T00:00:00Z')").bind(i + 1, 12001 + i)
		);
	});
	await db.batch(out);
}

beforeAll(async () => {
	await migrate(db);
	await db.batch(statements(seed).map((s) => db.prepare(s)));
	await craft();
});

const users = [
	{ id: 1, currency: 'BRL' },
	{ id: 2, currency: 'BRL' },
	{ id: 3, currency: 'USD' },
	{ id: 11, currency: 'BRL' },
	{ id: 12, currency: 'BRL' }
];

describe('dashboard: SQL facets equal the old whole-collection JS aggregation', () => {
	for (const user of users) {
		it(`user ${user.id}`, async () => {
			const items = await getAllCollection(db, user.id);
			const old = await referenceLoadDeals(db, user, today);
			const countries = byCountry(items);
			const now = await loadDashboard(db, user, today);
			expect(now.total).toBe(items.length);
			expect(now.decades).toEqual(byDecade(items));
			expect(now.genres).toEqual(byGenre(items));
			expect(now.countries).toEqual(countries);
			expect(now.countriesCollecting).toBe(countries.unknown > items.length / 2);
			expect(now.formats).toEqual(byFormat(items));
			expect(now.value).toEqual(await getCollectionValue(db, user.id));
			expect(now.wantCount).toBe(old.wants.length);
			expect(now.dealCount).toBe(old.deals.length);
			expect(now.deals).toEqual(old.deals.slice(0, 4));
			expect(now.dealsCollecting).toBe(!old.enoughHistory);
			expect(now.currency).toBe(user.currency);
			if (items.length === 0) expect(now.pick).toBeNull();
			else expect(items.map((i) => i.instanceId)).toContain(now.pick!.instanceId);
		});
	}

	it('the odd-shaped user is as expected (guards the fixture itself)', async () => {
		const now = await loadDashboard(db, { id: 11, currency: 'BRL' }, today);
		expect(now.total).toBe(9);
		expect(now.decades.unknown).toBe(2); // null and 0
		expect(now.genres.unknown).toBe(3); // [], malformed JSON, a JSON object
	});
});

describe('dashboard: D1 round trips and rows', () => {
	for (const user of [users[0], users[2]]) {
		it(`seed user ${user.id}: at most 4 round trips and a handful of rows, whatever the collection size`, async () => {
			const c = countingDb(db);
			await loadDashboard(c.db, user, today);
			expect(c.stats.trips).toBeLessThanOrEqual(4);
			// 1 totals + decades + 7 formats + 5 countries + 6 genres + value + deals (<= 12 + 4) + pick: far below the collection size
			expect(c.stats.rows).toBeLessThanOrEqual(60);
			expect(c.stats.maxBinds).toBeLessThanOrEqual(10);
		});
	}
});
