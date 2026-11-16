import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../../seed/dev.sql?raw';
import { badgeUpdateStatement, BADGE_COLUMNS, BADGE_MIN, readBadge, type BadgeRow } from '../../src/lib/server/db/badge';
import { getShell } from '../../src/lib/server/db/library';
import { upsertUser } from '../../src/lib/server/db/users';
import { createDiscogsClient } from './support/discogs-client';
import { createMockFetch } from '../../src/lib/server/discogs/mock';
import { runSyncStep } from './sync-helpers';
import { POST as seen } from '../../src/routes/api/badge/seen/+server';
import { migrate } from './helpers';
import { referenceBadgeFor } from './reference-badge';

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

type FullRow = BadgeRow & { badge_at: string | null };
const row = (id: number) =>
	db.prepare(`SELECT ${BADGE_COLUMNS}, badge_at FROM users WHERE id = ?`).bind(id).first<FullRow>() as Promise<FullRow>;
const compute = async (id: number) => {
	await badgeUpdateStatement(db, id).run();
	return readBadge(await row(id));
};

/** A user with one item per entry (genres JSON text, styles JSON text). */
async function craftUser(id: number, items: Array<[string, string]>) {
	const out: D1PreparedStatement[] = [
		db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (?, ?, 'USD', '2026-01-01')").bind(id, `u${id}`)
	];
	items.forEach(([genres, styles], i) => {
		const rid = id * 1000 + i;
		out.push(
			db
				.prepare(
					"INSERT INTO releases (user_id, id, title, artist, year, country, format, format_text, genres, styles, search_text) VALUES (?, ?, 'T', 'A', 1980, 'UK', 'LP', 'LP', ?, ?, 'x')"
				)
				.bind(id, rid, genres, styles),
			db
				.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (?, ?, ?, 1, '2026-01-01T00:00:00Z')")
				.bind(id, i + 1, rid)
		);
	});
	await db.batch(out);
}

const many = (n: number, genres: string, styles: string): Array<[string, string]> => Array.from({ length: n }, () => [genres, styles]);

beforeAll(async () => {
	await migrate(db);
	await db.batch(statements(seed).map((s) => db.prepare(s)));
	// 21: tie between Zed and Alpha (6 each) plus 4 items without a genre; Zed styles repeat inside one array.
	await craftUser(21, [
		['["Zed"]', '["b","b","a"]'],
		...many(5, '["Zed"]', '["b","c"]'),
		...many(6, '["Alpha","Alpha"]', '["x"]'),
		...many(4, '[]', '[]')
	]);
	// 22: odd JSON around ten Rock items (a non-string genre, malformed styles, an object, malformed genres).
	await craftUser(22, [...many(10, '["Rock", 5]', 'not json'), ['not json', '[]'], ['{"a":"b"}', '[]'], ['[null]', '[]']]);
	// 23: nine items with a genre (below the minimum) plus one without.
	await craftUser(23, [...many(9, '["Rock"]', '[]'), ['[]', '[]']]);
});

describe('badge SQL equals the JS oracle', () => {
	for (const id of [1, 2, 3, 4, 5, 6, 21, 22, 23]) {
		it(`user ${id}`, async () => {
			expect((await compute(id)).badge).toEqual((await referenceBadgeFor(db, id)).badge);
		});
	}

	it('known values for the seed users', async () => {
		expect((await compute(4)).badge).toEqual({ genre: 'Latin', count: 8, total: 12, percent: 67, styles: ['MPB', 'Samba'] });
		expect((await compute(5)).badge).toMatchObject({ genre: 'Jazz', count: 8, total: 12 });
		expect((await compute(1)).badge).toMatchObject({ genre: 'Rock', total: 60 });
	});

	it('below the minimum (and empty) there is no badge', async () => {
		expect((await compute(6)).badge).toBeNull();
		expect((await compute(2)).badge).toBeNull();
		expect((await compute(23)).badge).toBeNull();
		expect(BADGE_MIN).toBe(10);
	});

	it('a tie goes to the lower code-unit label; styles count once per item', async () => {
		expect((await compute(21)).badge).toEqual({ genre: 'Alpha', count: 6, total: 16, percent: 38, styles: ['x'] });
		// Move one Alpha item to Zed: Zed 7, Alpha 5. Zed styles: b x6, c x5, a x1, x x1 -> tie a/x by label.
		await db.prepare('UPDATE releases SET genres = \'["Zed"]\' WHERE id = 21006').run();
		expect((await compute(21)).badge).toEqual({ genre: 'Zed', count: 7, total: 16, percent: 44, styles: ['b', 'c', 'a'] });
	});

	it('malformed genre and style JSON never throws and only text genres count', async () => {
		expect((await compute(22)).badge).toEqual({ genre: 'Rock', count: 10, total: 13, percent: 77, styles: [] });
	});

	it('readBadge: percent rounds to an integer; malformed styles read as []', () => {
		const base = { badge_genre: 'Rock', badge_count: 1, badge_total: 3, badge_styles: '["a"]', badge_seen_genre: null };
		expect(readBadge(base).badge!.percent).toBe(33);
		expect(readBadge({ ...base, badge_count: 2 }).badge!.percent).toBe(67);
		expect(readBadge({ ...base, badge_styles: '{oops' }).badge!.styles).toEqual([]);
		expect(readBadge({ ...base, badge_styles: '{"a":1}' }).badge!.styles).toEqual([]);
		expect(readBadge({ ...base, badge_genre: null }).badge).toBeNull();
	});

	it('badge_seen_genre survives a recompute above the minimum and is cleared below it', async () => {
		await db.prepare("UPDATE users SET badge_seen_genre = 'Latin' WHERE id = 4").run();
		expect((await compute(4)).seenGenre).toBe('Latin');
		await db.prepare('DELETE FROM collection_items WHERE user_id = 4 AND instance_id <= 400004').run(); // 8 items left
		expect(await compute(4)).toEqual({ badge: null, seenGenre: null });
		const r = await row(4);
		expect(r).toMatchObject({ badge_genre: null, badge_count: null, badge_total: null, badge_styles: null, badge_seen_genre: null });
		expect(r.badge_at).not.toBeNull();
	});

	it('the guard condition keeps the update from applying', async () => {
		await db.prepare('UPDATE users SET badge_at = NULL, badge_genre = NULL WHERE id = 5').run();
		await badgeUpdateStatement(db, 5, { sql: '? = ?', binds: [1, 2] }).run();
		expect((await row(5)).badge_at).toBeNull();
		await badgeUpdateStatement(db, 5, { sql: '? = ?', binds: [1, 1] }).run();
		expect((await row(5)).badge_genre).toBe('Jazz');
	});
});

describe('shell data', () => {
	it('carries the badge read from the users row, and an empty one for no badge or no user', async () => {
		await compute(5);
		const shell = await getShell(db, 5);
		expect(shell.badge.badge).toMatchObject({ genre: 'Jazz', count: 8 });
		expect(shell.badge.seenGenre).toBeNull();
		expect((await getShell(db, 2)).badge).toEqual({ badge: null, seenGenre: null });
		expect((await getShell(db, 99999)).badge).toEqual({ badge: null, seenGenre: null });
	});
});

describe('lazy compute in the shell (every page)', () => {
	it('does not compute while the user has never completed a sync (partial collection)', async () => {
		await db.prepare('UPDATE users SET badge_genre = NULL, badge_count = NULL, badge_total = NULL, badge_styles = NULL, badge_at = NULL, last_sync_at = NULL WHERE id = 5').run();
		const d = await getShell(db, 5);
		expect(d.badge.badge).toBeNull();
		expect((await row(5)).badge_at).toBeNull();
		await db.prepare("UPDATE users SET last_sync_at = '2026-01-01T00:00:00Z' WHERE id = 5").run();
		expect((await getShell(db, 5)).badge.badge).toMatchObject({ genre: 'Jazz' });
	});

	it('computes once when badge_at is NULL and the collection is not empty, and not again', async () => {
		await db
			.prepare('UPDATE users SET badge_genre = NULL, badge_count = NULL, badge_total = NULL, badge_styles = NULL, badge_at = NULL, badge_seen_genre = NULL WHERE id = 3')
			.run();
		const first = await getShell(db, 3);
		expect(first.badge.badge).toMatchObject({ genre: 'Rock', total: 130 });
		expect((await row(3)).badge_at).not.toBeNull();
		await db.prepare('UPDATE users SET badge_count = 1 WHERE id = 3').run(); // a recompute would overwrite this
		expect((await getShell(db, 3)).badge.badge!.count).toBe(1);
	});

	it('does nothing for an empty collection (badge_at stays NULL)', async () => {
		await db.prepare('UPDATE users SET badge_at = NULL WHERE id = 2').run(); // earlier tests computed it by hand
		const d = await getShell(db, 2);
		expect(d.badge).toEqual({ badge: null, seenGenre: null });
		expect((await row(2)).badge_at).toBeNull();
	});
});

describe('sync', () => {
	const user = { id: 9101, username: 'mockuser', currency: 'BRL', locale: 'pt' as const };
	const client = () => createDiscogsClient({ consumerKey: 'k', consumerSecret: 's', fetch: createMockFetch() });

	it('steps before done leave the badge alone; reaching done computes it', async () => {
		await upsertUser(db, { id: user.id, username: user.username, currency: 'BRL', tokenEnc: 'x' });
		await db
			.prepare(
				"UPDATE users SET badge_genre = 'Old', badge_count = 1, badge_total = 2, badge_styles = '[]', badge_seen_genre = 'Old', badge_at = '2026-01-01T00:00:00Z' WHERE id = ?"
			)
			.bind(user.id)
			.run();
		let last = '';
		for (let i = 0; i < 20 && last !== 'done'; i++) {
			const p = await runSyncStep(db, client(), user);
			expect(p.error).toBeNull();
			last = p.phase;
			if (last !== 'done') expect(await row(user.id)).toMatchObject({ badge_genre: 'Old', badge_count: 1, badge_at: '2026-01-01T00:00:00Z' });
		}
		expect(last).toBe('done');
		const after = await row(user.id);
		expect(after.badge_genre).not.toBe('Old');
		expect(after.badge_genre).not.toBeNull();
		expect(after.badge_total).toBe(150);
		expect(after.badge_seen_genre).toBe('Old'); // kept: the collection is above the minimum
		expect(readBadge(after).badge).toEqual((await referenceBadgeFor(db, user.id)).badge);
	});
});

describe('POST /api/badge/seen', () => {
	const call = (user: { id: number } | null, headers: Record<string, string> = {}, body: unknown = { genre: 'Jazz' }) => {
		const url = new URL('http://localhost:4173/disclens/api/badge/seen');
		const init = { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) };
		return seen({ locals: { user }, request: new Request(url, init), url } as unknown as Parameters<typeof seen>[0]);
	};
	const origin = { origin: 'http://localhost:4173' };

	it('marks the current genre as seen and answers 204', async () => {
		await compute(5);
		await db.prepare('UPDATE users SET badge_seen_genre = NULL WHERE id = 5').run();
		const res = await call({ id: 5 }, origin);
		expect(res.status).toBe(204);
		expect((await row(5)).badge_seen_genre).toBe('Jazz');
	});

	it('does not mark a genre that is no longer the badge genre', async () => {
		await compute(5);
		await db.prepare('UPDATE users SET badge_seen_genre = NULL WHERE id = 5').run();
		expect((await call({ id: 5 }, origin, { genre: 'Not Jazz' })).status).toBe(204);
		expect((await row(5)).badge_seen_genre).toBeNull();
	});

	it('400 for a missing or malformed body', async () => {
		await compute(5);
		expect((await call({ id: 5 }, origin, '')).status).toBe(400);
		expect((await call({ id: 5 }, origin, 'nope')).status).toBe(400);
		expect((await call({ id: 5 }, origin, {})).status).toBe(400);
		expect((await call({ id: 5 }, origin, { genre: 7 })).status).toBe(400);
	});

	it('403 without a same-origin Origin header, and nothing changes', async () => {
		await compute(5);
		await db.prepare('UPDATE users SET badge_seen_genre = NULL WHERE id = 5').run();
		expect((await call({ id: 5 })).status).toBe(403);
		expect((await call({ id: 5 }, { origin: 'https://evil.example' })).status).toBe(403);
		expect((await row(5)).badge_seen_genre).toBeNull();
	});

	it('401 when logged out', async () => {
		expect((await call(null, origin)).status).toBe(401);
	});
});

describe('badge isolation between users', () => {
	it("a non-null badge is computed from the user's own items only; another user's items and genres never leak in", async () => {
		await craftUser(61, many(BADGE_MIN, '["Rock"]', '["Punk"]'));
		await craftUser(62, [...many(BADGE_MIN + 3, '["Jazz"]', '["Bebop"]'), ...many(2, '["Rock"]', '["Punk"]')]);
		const a = await compute(61);
		expect(a.badge).toEqual({ genre: 'Rock', count: BADGE_MIN, total: BADGE_MIN, percent: 100, styles: ['Punk'] });
		const b = await compute(62);
		expect(b.badge).toEqual({ genre: 'Jazz', count: BADGE_MIN + 3, total: BADGE_MIN + 5, percent: 87, styles: ['Bebop'] });
		// recomputing one user leaves the other's columns alone
		await db.prepare("UPDATE releases SET genres = '[\"Folk\"]' WHERE user_id = 62").run();
		await compute(62);
		expect(readBadge(await row(61)).badge).toEqual(a.badge);
	});
});
