import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../../seed/dev.sql?raw';
import { shiftDay } from '../../src/lib/deals';
import { loadDeals } from '../../src/lib/server/deals';
import { countingDb } from './counting-db';
import { migrate } from './helpers';
import { referenceLoadDeals } from './reference-deals';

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

/** A crafted user (id 9, BRL) whose wants cover every branch and boundary of the rule. */
async function craft() {
	const out: D1PreparedStatement[] = [
		db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (9, 'crafted', 'BRL', '2026-01-01')")
	];
	const rel = (id: number, title: string) => {
		out.push(
			db
				.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text) VALUES (9, ?, ?, 'A', 'LP', 'LP', '[]', '[]', ?)")
				.bind(id, title, title.toLowerCase()),
			db.prepare("INSERT INTO wants (user_id, release_id, date_added) VALUES (9, ?, ?)").bind(id, `2026-01-${String(1 + (id % 20)).padStart(2, '0')}T00:00:00Z`),
			// A current price checked just now: only a price checked within six hours may be shown (see the freshness describe).
			db
				.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (9, ?, 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'))")
				.bind(id)
		);
	};
	/** `days` is the number of days ago, price/copies per day; null price allowed. */
	const snap = (id: number, daysAgo: number, price: number | null, copies: number) =>
		out.push(
			db
				.prepare("INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (9, ?, date('now', ?), ?, ?)")
				.bind(id, `-${daysAgo} days`, price, copies)
		);
	const run = (id: number, from: number, n: number, price: number | null, copies = 5) => {
		for (let d = from; d < from + n; d++) snap(id, d, price, copies);
	};
	rel(9001, 'Drop');
	run(9001, 1, 10, 100);
	snap(9001, 0, 85, 5);
	rel(9002, 'Back in stock');
	snap(9002, 1, null, 0);
	snap(9002, 0, 100, 2);
	rel(9003, 'Lowest only');
	run(9003, 31, 8, 100); // outside the 30-day window: no drop, but 8 earlier prices
	snap(9003, 0, 95, 5);
	rel(9004, 'Exactly at threshold');
	run(9004, 1, 10, 100);
	snap(9004, 0, 90, 5);
	rel(9005, 'Today without price');
	run(9005, 1, 10, 100);
	snap(9005, 0, null, 0);
	rel(9006, 'No snapshot today');
	run(9006, 1, 10, 100);
	rel(9007, 'Short history');
	run(9007, 1, 6, 100);
	snap(9007, 0, 10, 5);
	rel(9008, 'Tie');
	run(9008, 1, 8, 50);
	snap(9008, 0, 40, 5);
	rel(9009, 'Tie');
	run(9009, 1, 8, 50);
	snap(9009, 0, 40, 5);
	rel(9010, 'Float average');
	for (let d = 1; d <= 9; d++) snap(9010, d, 33.33 + d * 0.17, 5);
	snap(9010, 0, 24.5, 5);
	rel(9011, 'Back after long gap');
	snap(9011, 45, null, 0);
	snap(9011, 0, 80, 1);
	rel(9012, 'Old snapshot beyond history');
	snap(9012, 70, 10, 5);
	snap(9012, 0, 10, 5);
	rel(9013, 'Null earlier prices');
	run(9013, 1, 6, 100);
	run(9013, 7, 4, null, 0);
	snap(9013, 0, 50, 5);
	rel(9014, 'No snapshots at all');
	// The current price mirrors today's snapshot (null price and 0 copies when there is none), as the refresh would write it.
	out.push(
		db.prepare(
			`UPDATE release_prices SET
			   lowest_price = (SELECT s.lowest_price FROM price_snapshots s WHERE s.user_id = release_prices.user_id AND s.release_id = release_prices.release_id AND s.day = date('now')),
			   num_for_sale = COALESCE((SELECT s.num_for_sale FROM price_snapshots s WHERE s.user_id = release_prices.user_id AND s.release_id = release_prices.release_id AND s.day = date('now')), 0)
			 WHERE user_id = 9 AND release_id BETWEEN 9001 AND 9014`
		)
	);
	await db.batch(out);
}

beforeAll(async () => {
	await migrate(db);
	await db.batch(statements(seed).map((s) => db.prepare(s)));
	await craft();
});

const shape = (r: { deals: Array<{ want: { id: number }; reason: string; dropPct: number | null }> }) =>
	r.deals.map((d) => [d.want.id, d.reason, d.dropPct]);

describe('loadDeals: the SQL aggregate gives the same answers as the old JS path', () => {
	for (const id of [1, 3, 9]) {
		it(`user ${id}: deals (order included), want count and history verdict are unchanged`, async () => {
			const user = { id, currency: id === 1 ? 'BRL' : id === 3 ? 'USD' : 'BRL' };
			const old = await referenceLoadDeals(db, user, today);
			const now = await loadDeals(db, user, today);
			expect(shape(now)).toEqual(shape(old));
			expect(now.deals.map((d) => d.want)).toEqual(old.deals.map((d) => d.want));
			expect(now.wantCount).toBe(old.wants.length);
			expect(now.enoughHistory).toBe(old.enoughHistory);
			expect(now.dealCount).toBe(old.deals.length);
			const collecting = old.deals.length === 0 && old.wants.length > 0 && !old.enoughHistory;
			expect(now.collectingWants).toEqual(collecting ? old.wants : []);
		});
	}

	it('the crafted user exercises every reason and the boundary cases', async () => {
		const now = await loadDeals(db, { id: 9, currency: 'BRL' }, today);
		const byId = Object.fromEntries(shape(now).map(([id, reason, pct]) => [id, [reason, pct]]));
		expect(byId[9001]).toEqual(['drop', 15]);
		expect(byId[9004]).toEqual(['drop', 10]); // exactly average x 0.9 counts
		expect(byId[9002]).toEqual(['back', null]);
		expect(byId[9003]).toEqual(['lowest', null]);
		expect(byId[9005]).toBeUndefined();
		expect(byId[9006]).toBeUndefined();
		expect(byId[9007]).toBeUndefined();
		expect(byId[9011]).toEqual(['back', null]);
		expect(byId[9013]).toBeUndefined();
		expect(now.deals.length).toBeGreaterThanOrEqual(6);
	});

	it('the dashboard preview (limit 4) is the first four of the same ranking, and still reports the full count', async () => {
		const user = { id: 9, currency: 'BRL' };
		const all = await loadDeals(db, user, today);
		const preview = await loadDeals(db, user, today, 4);
		expect(shape(preview)).toEqual(shape(all).slice(0, 4));
		expect(preview.dealCount).toBe(all.deals.length);
	});

	it('a user with no wants gets an empty answer', async () => {
		const now = await loadDeals(db, { id: 2, currency: 'BRL' }, today);
		expect(now).toMatchObject({ wantCount: 0, deals: [], dealCount: 0, collectingWants: [] });
	});
});

describe('loadDeals: D1 round trips and rows', () => {
	it('seed user 1 (12 wants): at most 2 round trips, rows no more than the wantlist and the deals', async () => {
		const c = countingDb(db);
		const r = await loadDeals(c.db, { id: 1, currency: 'BRL' }, today);
		expect(c.stats.trips).toBeLessThanOrEqual(2);
		// count row + one aggregate row per want with snapshots + the deal wants
		expect(c.stats.rows).toBeLessThanOrEqual(1 + 12 + r.deals.length);
		console.info(`[f2] deals page, user 1: ${c.stats.trips} round trips, ${c.stats.rows} rows`);
	});

	it('collecting (no deal, short history): count + aggregate + the wantlist, 2 round trips', async () => {
		await db.batch([
			db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (10, 'young', 'BRL', '2026-01-01')"),
			db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text) VALUES (10, 2001, 'a', 'A', 'LP', 'LP', '[]', '[]', 'a'), (10, 2002, 'b', 'A', 'LP', 'LP', '[]', '[]', 'b')"),
			db.prepare("INSERT INTO wants (user_id, release_id, date_added) VALUES (10, 2001, '2026-01-01T00:00:00Z'), (10, 2002, '2026-01-02T00:00:00Z')")
		]);
		// a new user: it holds its own rows for the two wants and has no snapshot history yet
		const c = countingDb(db);
		const r = await loadDeals(c.db, { id: 10, currency: 'BRL' }, today);
		expect(r.collectingWants).toHaveLength(2);
		expect(c.stats.trips).toBe(2);
	});
});

describe('loadDeals: only fresh prices (six hours)', () => {
	const user = { id: 9, currency: 'BRL' };
	const setChecked = (id: number, modifier: string) =>
		db.prepare("UPDATE release_prices SET checked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now', ?) WHERE user_id = 9 AND release_id = ?").bind(modifier, id).run();

	it('a deal whose price was checked 7 h ago is left out of the list and the count; 5 h 50 m still counts', async () => {
		const before = await loadDeals(db, user, today);
		expect(before.deals.map((d) => d.want.id)).toContain(9001);
		await setChecked(9001, '-7 hours');
		await setChecked(9004, '-5 hours');
		try {
			const after = await loadDeals(db, user, today);
			expect(after.deals.map((d) => d.want.id)).not.toContain(9001);
			expect(after.deals.map((d) => d.want.id)).toContain(9004);
			expect(after.dealCount).toBe(before.dealCount - 1);
			expect((await loadDeals(db, user, today, 4)).deals.map((d) => d.want.id)).not.toContain(9001);
			expect(after.deals.every((d) => d.want.priceCheckedAt !== null)).toBe(true);
		} finally {
			await setChecked(9001, '-0 hours');
			await setChecked(9004, '-0 hours');
		}
	});

	it('a fresh price is still a deal when there is no snapshot for today yet (just after UTC midnight)', async () => {
		await db.prepare("DELETE FROM price_snapshots WHERE user_id = 9 AND release_id = 9001 AND day = date('now')").run();
		const r = await loadDeals(db, user, today);
		expect(shape(r).find(([id]) => id === 9001)).toEqual([9001, 'drop', 15]);
	});

	it('after UTC midnight the price checked before it is still the current one: back, lowest and drop survive the day change', async () => {
		// The rule runs for "tomorrow" while the want's price (and snapshot) were written today: the snapshot of the
		// price's own day must not turn into history that the same price is compared against.
		const tomorrow = shiftDay(today, 1);
		const r = await loadDeals(db, user, tomorrow);
		const byId = Object.fromEntries(shape(r).map(([id, reason, pct]) => [id, [reason, pct]]));
		expect(byId[9002]).toEqual(['back', null]);
		expect(byId[9003]).toEqual(['lowest', null]);
		expect(byId[9001]).toEqual(['drop', 15]);
	});

	it('a want without any price row is not a deal', async () => {
		await db.prepare('DELETE FROM release_prices WHERE user_id = 9 AND release_id = 9001').run();
		try {
			expect((await loadDeals(db, user, today)).deals.map((d) => d.want.id)).not.toContain(9001);
		} finally {
			await db.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (9, 9001, 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'))").run();
		}
	});
});

describe('loadDeals: the previous-copies subquery never reads another user', () => {
	it("another user's newer snapshot of the same release id does not hide this user's back-in-stock", async () => {
		const wants = (uid: number) =>
			db.prepare('INSERT INTO wants (user_id, release_id, date_added) VALUES (?, 3001, ?)').bind(uid, '2026-01-01T00:00:00Z');
		const rel = (uid: number) =>
			db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text) VALUES (?, 3001, 'Same id', 'A', 'LP', 'LP', '[]', '[]', 'same id')").bind(uid);
		const snap = (uid: number, daysAgo: number, price: number | null, copies: number) =>
			db
				.prepare("INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (?, 3001, date('now', ?), ?, ?)")
				.bind(uid, `-${daysAgo} days`, price, copies);
		await db.batch([
			db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (11, 'iso-a', 'BRL', '2026-01-01'), (12, 'iso-b', 'BRL', '2026-01-01')"),
			rel(11),
			rel(12),
			wants(11),
			wants(12),
			db.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (11, 3001, 100, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))"),
			snap(11, 1, null, 0), // A: out of stock yesterday, back today
			snap(11, 0, 100, 2),
			snap(12, 1, 50, 7), // B: copies yesterday, the newest earlier snapshot of the same release id
			snap(12, 0, 50, 7)
		]);
		const a = await loadDeals(db, { id: 11, currency: 'BRL' }, today);
		expect(a.deals.map((d) => [d.want.id, d.reason])).toEqual([[3001, 'back']]);
	});
});
