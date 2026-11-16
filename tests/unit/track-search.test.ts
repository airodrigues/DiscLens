import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { searchLibraryTracks } from '../../src/lib/server/db/tracks';
import { GET } from '../../src/routes/api/search/tracks/+server';
import { migrate } from './helpers';

const db = env.DB;
const U = 7001;
const OTHER = 7002;

const rel = (user: number, id: number, artist: string, title: string, tracks: string | null, tracksAt: string | null = '2026-01-01') =>
	db
		.prepare(
			`INSERT INTO releases (user_id, id, master_id, title, artist, year, country, format, format_text, genres, styles, label, thumb, enriched_at, search_text, tracks_text, tracks_at)
			 VALUES (?, ?, NULL, ?, ?, 1970, 'BR', 'LP', 'Vinyl, LP', '["Jazz"]', '[]', NULL, 'th.jpg', NULL, ?, ?, ?)`
		)
		.bind(user, id, title, artist, `${artist} ${title}`.toLowerCase(), tracks, tracksAt);
const have = (user: number, id: number) =>
	db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (?, ?, ?, 1, '2026-01-01')").bind(user, id, id);
const want = (user: number, id: number) => db.prepare("INSERT INTO wants (user_id, release_id, date_added) VALUES (?, ?, '2026-01-01')").bind(user, id);

const get = (user: { id: number } | null, q: string) =>
	GET({ locals: { user }, url: new URL(`http://localhost:4173/disclens/api/search/tracks?q=${encodeURIComponent(q)}`) } as unknown as Parameters<typeof GET>[0]);

beforeAll(async () => {
	await migrate(db);
	const future = new Date(Date.now() + 3600_000).toISOString();
	const past = new Date(Date.now() - 3600_000).toISOString();
	const stmts = [
		db.prepare("INSERT INTO users (id, username, currency, locale, created_at) VALUES (?, 'a', 'BRL', 'pt', '2026-01-01'), (?, 'b', 'BRL', 'pt', '2026-01-01')").bind(U, OTHER),
		rel(U, 1, 'Elis Regina', 'Elis & Tom', 'aguas de marco\nsoneto'),
		rel(U, 2, 'Beta Band', 'Pure', '100% pure\nother'),
		rel(U, 3, 'Axb', 'Underscore', 'axb\nzzz'),
		rel(U, 4, 'Wanted Artist', 'Wanted', 'aguas de marco'),
		rel(U, 5, 'Both', 'Both', 'aguas de marco'),
		rel(U, 6, 'Neither', 'Neither', 'aguas de marco'),
		rel(U, 7, 'Unread', 'Unread', null, null),
		rel(U, 8, 'Backoff', 'Backoff', null, null),
		rel(U, 9, 'Backoff Past', 'Backoff Past', null, null),
		rel(OTHER, 1, 'Other User', 'Other', 'aguas de marco'),
		have(U, 1), have(U, 2), have(U, 3), want(U, 4), have(U, 5), want(U, 5), want(U, 7), want(U, 8), want(U, 9),
		have(OTHER, 1),
		db.prepare('INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) VALUES (?, 8, 1, ?), (?, 9, 1, ?)').bind(U, future, U, past)
	];
	for (let i = 0; i < 55; i++) {
		stmts.push(rel(U, 100 + i, `Zed ${String(i).padStart(2, '0')}`, 'Many', 'cancao comum'), have(U, 100 + i));
	}
	await db.batch(stmts);
});

describe('searchLibraryTracks', () => {
	it('matches the phrase, ignoring accents and case, never out of order', async () => {
		const a = await searchLibraryTracks(db, U, 'Águas de Março');
		expect(a.results.map((r) => r.id)).toEqual([5, 1, 4]); // by artist: Both, Elis Regina, Wanted Artist
		expect((await searchLibraryTracks(db, U, 'marco aguas')).results).toEqual([]);
	});
	it('treats % and _ literally', async () => {
		expect((await searchLibraryTracks(db, U, '100% pure')).results.map((r) => r.id)).toEqual([2]);
		expect((await searchLibraryTracks(db, U, '0% p')).results.map((r) => r.id)).toEqual([2]);
		expect((await searchLibraryTracks(db, U, 'a_b')).results).toEqual([]);
	});
	it('status have wins over want; other users and unheld releases never appear', async () => {
		const a = await searchLibraryTracks(db, U, 'aguas de marco');
		expect(Object.fromEntries(a.results.map((r) => [r.id, r.status]))).toEqual({ 1: 'have', 4: 'want', 5: 'have' });
		const o = await searchLibraryTracks(db, OTHER, 'aguas de marco');
		expect(o.results.map((r) => r.artist)).toEqual(['Other User']);
	});
	it('carries ReleaseSummary fields', async () => {
		const [r] = (await searchLibraryTracks(db, U, 'soneto')).results;
		expect(r).toMatchObject({ id: 1, masterId: null, title: 'Elis & Tom', artist: 'Elis Regina', year: 1970, format: 'LP', formatText: 'Vinyl, LP', genres: ['Jazz'], styles: [], thumb: 'th.jpg', status: 'have' });
	});
	it('limits to 50, ordered by artist', async () => {
		const a = await searchLibraryTracks(db, U, 'cancao comum');
		expect(a.results).toHaveLength(50);
		expect(a.results[0].artist).toBe('Zed 00');
		expect(a.more).toBe(true); // 55 match
		expect((await searchLibraryTracks(db, U, 'soneto')).more).toBe(false);
	});
	it('answers an empty answer for a needle shorter than 2 after normalizing, without querying', async () => {
		for (const t of ['a', '', '́ ́']) {
			expect(await searchLibraryTracks(db, U, t)).toEqual({ results: [], more: false, read: 0, total: 0 });
		}
	});
	it('counts total and read, skipping releases in active backoff', async () => {
		const a = await searchLibraryTracks(db, U, 'soneto');
		// the user's releases rows: 1..9 + 55 = 64 (a sync sweep keeps only held ones, so the count has no HELD check); pending: 7 and 9 (8 is in active backoff)
		expect(a.total).toBe(64);
		expect(a.read).toBe(62);
	});
});

describe('GET /api/search/tracks', () => {
	it('401 without a session', async () => {
		expect((await get(null, 'soneto')).status).toBe(401);
	});
	it('400 for too short, too long or empty-after-normalizing terms', async () => {
		for (const q of ['a', 'x'.repeat(101), '́ ́', '']) {
			const res = await get({ id: U }, q);
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error: 'invalid' });
		}
	});
	it('200 with the answer shape and no-store', async () => {
		const res = await get({ id: U }, 'soneto');
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		const body = (await res.json()) as { results: unknown[]; read: number; total: number };
		expect(body.results).toHaveLength(1);
		expect(body.total).toBe(64);
	});
});
