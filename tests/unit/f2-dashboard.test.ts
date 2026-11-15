import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../../seed/dev.sql?raw';
import { getCollectionValue } from '../../src/lib/server/db/library';
import { loadDashboard } from '../../src/lib/server/dashboard';
import { countingDb } from './counting-db';
import { migrate } from './helpers';
import { referenceLoadDeals } from './reference-deals';
import { monthStart } from '../../src/lib/stats';
import { placeCountries } from '../../src/lib/countries';
import mapIds from '../../src/lib/geo/map-ids.json';
import { byArtist, byCountry, byDecade, byDecadeGenre, byFormat, byGenre, byLabel, byMonth, byStyle, getAllCollection } from './reference-stats';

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
				.prepare("INSERT INTO releases (user_id, id, title, artist, year, country, format, format_text, genres, styles, search_text) VALUES (11, ?, ?, 'A', ?, ?, ?, ?, ?, '[]', 'x')")
				.bind(id, `T${id}`, year, country, format, format, genres)
		);
	}
	// Styles repeated in one array count once per item; some releases have labels, the rest NULL (or empty).
	out.push(db.prepare(`UPDATE releases SET styles = '["Bossa Nova","Bossa Nova"]' WHERE id = 11001`));
	out.push(db.prepare(`UPDATE releases SET styles = '["Hard Rock", 7]', label = 'Parlophone' WHERE id = 11006`));
	out.push(db.prepare(`UPDATE releases SET styles = '["Bossa Nova"]', label = 'Parlophone' WHERE id = 11007`));
	out.push(db.prepare(`UPDATE releases SET label = '' WHERE id = 11008`));
	// Recent additions (2 months ago), except the second copy of 11001: added 30 months ago, outside the 24-month series.
	const recent = `${monthStart(today, 2)}T00:00:00Z`;
	const old = `${monthStart(today, 30)}T00:00:00Z`;
	let inst = 1;
	for (const [id] of [...rows, rows[0]]) {
		out.push(
			db
				.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (11, ?, ?, 1, ?)')
				.bind(inst, id, inst === rows.length + 1 ? old : recent)
		);
		inst++;
	}
	// User 13: the first genre is not a string, so the item has no primary genre ("Outros") although Jazz is still counted.
	out.push(
		db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (13, 'nonstring', 'BRL', '2026-01-01')"),
		db.prepare(
			`INSERT INTO releases (user_id, id, title, artist, year, country, format, format_text, genres, styles, search_text) VALUES (13, 13001, 'T', 'A', 1985, 'UK', 'LP', 'LP', '[5,"Jazz"]', '[]', 'x')`
		),
		db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (13, 1, 13001, 1, '2026-01-01T00:00:00Z')")
	);
	// User 12: equal counts, so the order is the tie-break (plain code-unit order: uppercase before lowercase, accents last).
	out.push(db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (12, 'ties', 'BRL', '2026-01-01')"));
	['b', 'Z', 'a', 'Á', 'z'].forEach((g, i) => {
		out.push(
			db
				.prepare("INSERT INTO releases (user_id, id, title, artist, year, country, format, format_text, genres, styles, search_text) VALUES (12, ?, 'T', 'A', 1980, ?, 'LP', 'LP', ?, '[]', 'x')")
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
			expect(now.genreSlots).toEqual(byGenre(items).buckets.map((b) => b.label));
			expect(now.decadeStacks).toEqual(byDecadeGenre(items, now.genreSlots));
			expect(now.styles).toEqual(byStyle(items));
			expect(now.months).toEqual(byMonth(items, today));
			expect(now.added12).toBe(byMonth(items, today).slice(-12).reduce((n, m) => n + m.count, 0));
			expect(now.artists).toEqual(byArtist(items));
			expect(now.labels).toEqual(byLabel(items));
			expect(now.countriesUnknown).toBe(countries.unknown);
			expect(now.countryMap).toEqual(placeCountries(countries.buckets, new Set<string>(mapIds)));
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

	it('places the demo user countries on and off the map', async () => {
		const now = await loadDashboard(db, { id: 1, currency: 'BRL' }, today);
		expect(now.countryMap.offMap).toEqual(
			expect.arrayContaining([
				{ discogs: 'Europe', kind: 'region', count: 2 },
				{ discogs: 'USSR', kind: 'former', count: 1 }
			])
		);
		expect(now.countryMap.onMap.find((c) => c.a2 === 'BR')).toMatchObject({ id: '076' });
	});

	it('the odd-shaped user is as expected (guards the fixture itself)', async () => {
		const now = await loadDashboard(db, { id: 11, currency: 'BRL' }, today);
		expect(now.total).toBe(9);
		expect(now.decades.unknown).toBe(2); // null and 0
		expect(now.genres.unknown).toBe(3); // [], malformed JSON, a JSON object
		expect(now.months.length).toBe(24);
		expect(now.months.at(-1)!.month).toBe(today.slice(0, 7));
		expect(now.months.reduce((n, m) => n + m.count, 0)).toBe(8); // the 30-month-old instance is outside the series
		expect(now.styles.find((s) => s.label === 'Bossa Nova')!.count).toBe(3); // two instances of 11001 + 11007
		expect(now.labels).toEqual([{ label: 'Parlophone', count: 2 }]); // NULL and '' excluded
	});

	it('a non-string first genre lands in Outros even though the genre is counted', async () => {
		const now = await loadDashboard(db, { id: 13, currency: 'BRL' }, today);
		expect(now.genreSlots).toEqual(['Jazz']);
		expect(now.decadeStacks).toEqual([{ label: '1980s', count: 1, segments: [{ label: null, slot: 0, count: 1 }] }]);
	});
});

describe('dashboard: D1 round trips and rows', () => {
	for (const user of [users[0], users[2]]) {
		it(`seed user ${user.id}: at most 4 round trips and a handful of rows, whatever the collection size`, async () => {
			const c = countingDb(db);
			await loadDashboard(c.db, user, today);
			expect(c.stats.trips).toBeLessThanOrEqual(4);
			// 1 totals + decades x genres + 7 formats + 5 countries + 6 genres + styles + 24 months + artists + labels + value + deals (<= 12 + 4) + pick: bounded by the groups, far below the collection size
			expect(c.stats.rows).toBeLessThanOrEqual(160);
			expect(c.stats.maxBinds).toBeLessThanOrEqual(10);
		});
	}
});
