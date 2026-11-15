import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { encrypt } from '../../src/lib/server/crypto';
import { DigFailure, digClientFor, digErrorResponse, getMatchEntries, getReleaseDetail, searchReleases } from '../../src/lib/server/dig';
import { searchLocal } from '../../src/lib/offline/library';
import { countingDb } from './counting-db';
import { DiscogsError } from '../../src/lib/server/discogs/client';
import { createSession, SESSION_COOKIE } from '../../src/lib/server/session';
import { GET as getLibrary } from '../../src/routes/api/library/+server';
import { GET as getRelease } from '../../src/routes/api/release/[id]/+server';
import { GET as getSearch } from '../../src/routes/api/search/+server';
import { fakeCookies, migrate, TEST_KEY_B64 } from './helpers';

const db = env.DB;
const e = env as unknown as Record<string, string | undefined>;
const base = 'http://localhost:4173/disclens/api';
// User 5001 has a (fake) token and the currency EUR; 5002 has no token.
const withToken = { id: 5001, username: 'tok', currency: 'EUR', locale: 'pt' as const };
const noToken = { id: 5002, username: 'plain', currency: 'BRL', locale: 'pt' as const };
const saved = { mock: e.DISCOGS_MOCK, allow: e.ALLOW_MOCK, key: e.TOKEN_ENC_KEY };

type User = typeof withToken | null;

async function search(user: User, qs: string, h: Record<string, string> = {}, cookies = fakeCookies()) {
	const url = new URL(`${base}/search?${qs}`);
	return await getSearch({
		locals: { user },
		cookies,
		request: new Request(url, { headers: new Headers(h) }),
		url
	} as unknown as Parameters<typeof getSearch>[0]);
}
async function release(user: User, id: string, h: Record<string, string> = {}, cookies = fakeCookies()) {
	const url = new URL(`${base}/release/${id}`);
	return await getRelease({
		locals: { user },
		cookies,
		params: { id },
		request: new Request(url, { headers: new Headers(h) }),
		url
	} as unknown as Parameters<typeof getRelease>[0]);
}
const library = (user: User) => getLibrary({ locals: { user } } as unknown as Parameters<typeof getLibrary>[0]);

const rel = (id: number, master: number | null, title: string) =>
	db
		.prepare(
			"INSERT OR REPLACE INTO releases (user_id, id, master_id, title, artist, year, country, format, format_text, genres, styles, label, thumb, enriched_at, search_text) VALUES (5001, ?, ?, ?, 'Elektra Quartet', 1963, 'UK', 'LP', 'Vinyl, LP', '[]', '[]', NULL, NULL, NULL, ?)"
		)
		.bind(id, master, title, title.toLowerCase());

beforeAll(async () => {
	await migrate(db);
	e.TOKEN_ENC_KEY = TEST_KEY_B64;
	e.DISCOGS_MOCK = '1';
	e.ALLOW_MOCK = '1'; // direct calls of digClientFor; the routes derive it from the request host
	const tokenEnc = await encrypt(JSON.stringify({ key: 'k', secret: 's' }), TEST_KEY_B64, 'user-token');
	await db.batch([
		db
			.prepare("INSERT INTO users (id, username, currency, locale, token_enc, created_at) VALUES (5001, 'tok', 'EUR', 'pt', ?, '2026-01-01')")
			.bind(tokenEnc),
		db.prepare("INSERT INTO users (id, username, currency, locale, token_enc, created_at) VALUES (5002, 'plain', 'BRL', 'pt', NULL, '2026-01-01')"),
		rel(1002, 50001, 'Golden Orchestra'),
		rel(2001, null, 'Broken Garden'),
		db.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (5001, 1, 1002, 1, '2026-01-01'), (5001, 2, 1002, 1, '2026-01-02')"),
		db.prepare("INSERT INTO wants (user_id, release_id, date_added) VALUES (5001, 2001, '2026-01-01'), (5001, 1002, '2026-01-01')")
	]);
});
afterAll(() => {
	e.DISCOGS_MOCK = saved.mock;
	e.ALLOW_MOCK = saved.allow;
	e.TOKEN_ENC_KEY = saved.key;
});

async function withoutMock<T>(fn: () => Promise<T>): Promise<T> {
	e.DISCOGS_MOCK = '';
	try {
		return await fn();
	} finally {
		e.DISCOGS_MOCK = '1';
	}
}

describe('GET /api/library', () => {
	it('401 without a user', async () => {
		expect((await library(null)).status).toBe(401);
	});
	it('one entry per release; owned and wanted yields one, "have" wins', async () => {
		const { userId, entries: body } = (await (await library(withToken)).json()) as {
			userId: number;
			entries: Array<{ releaseId: number; status: string; masterId: number | null }>;
		};
		expect(userId).toBe(withToken.id);
		expect(body.map((x) => `${x.releaseId}:${x.status}`)).toEqual(['1002:have', '2001:want']);
		expect(body[0].masterId).toBe(50001);
		expect(JSON.stringify(body)).not.toContain('token');
	});
	it('is empty for a user without library', async () => {
		expect(await (await library(noToken)).json()).toEqual({ userId: noToken.id, entries: [] });
	});
});

describe('GET /api/search', () => {
	it('401 without a user', async () => {
		expect((await search(null, 'q=golden')).status).toBe(401);
	});
	it('400 for invalid input', async () => {
		for (const qs of ['', 'q=a', 'barcode=123', 'barcode=12ab5678']) expect((await search(withToken, qs)).status).toBe(400);
	});
	it('matches results against the library', async () => {
		const res = await search(withToken, 'q=Golden%20Orchestra');
		expect(res.status).toBe(200);
		const body = (await res.json()) as Array<{ id: number; status: string; artist: string; title: string }>;
		expect(body.map((r) => [r.id, r.status])).toEqual([
			[1002, 'have'],
			[910201, 'have-other'],
			[910202, 'none']
		]);
		expect(body[0]).toMatchObject({ artist: 'Elektra Quartet', title: 'Golden Orchestra' });
	});
	it('finds by barcode and returns [] when nothing matches', async () => {
		expect(((await (await search(withToken, 'barcode=7891234567895')).json()) as unknown[]).length).toBe(1);
		expect(await (await search(withToken, 'q=zzzz%20nothing')).json()).toEqual([]);
	});
	it('stores nothing from search results', async () => {
		await search(withToken, 'q=kilo%20kane');
		const n = await db.prepare('SELECT COUNT(*) AS n FROM releases WHERE id IN (910101, 910102)').first<{ n: number }>();
		expect(n?.n).toBe(0);
	});
	it('a token-less user works in mock mode and gets 409 no_token otherwise', async () => {
		expect((await search(noToken, 'q=golden%20orchestra')).status).toBe(200);
		const res = await withoutMock(() => search(noToken, 'q=golden%20orchestra'));
		expect([res.status, await res.json()]).toEqual([409, { error: 'no_token' }]);
	});
	it('maps Discogs failures to short codes', async () => {
		const down = await search(withToken, 'q=golden%20orchestra', { 'x-mock-discogs-status': '500' });
		expect([down.status, await down.json()]).toEqual([503, { error: 'discogs_unavailable' }]);
		const failSearch = await search(withToken, 'q=golden%20orchestra', { 'x-mock-discogs-fail': 'search:1:502' });
		expect(failSearch.status).toBe(503);
	});
	it('401 from Discogs destroys the session', async () => {
		const cookies = fakeCookies();
		await createSession(db, 5001, cookies);
		expect(cookies.jar.get(SESSION_COOKIE)).toBeTruthy();
		const res = await search(withToken, 'q=golden%20orchestra', { 'x-mock-discogs-status': '401' }, cookies);
		expect([res.status, await res.json()]).toEqual([401, { error: 'unauthorized' }]);
		expect(cookies.jar.has(SESSION_COOKIE)).toBe(false);
		expect((await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = 5001').first<{ n: number }>())?.n).toBe(0);
	});
});

describe('error mapping', () => {
	it('429 -> 503 rate_limited and a failed Discogs call -> 503 discogs_unavailable', async () => {
		const limited = await digErrorResponse(new DiscogsError(429, 'x'), db, fakeCookies(), 'search');
		expect([limited.status, await limited.json()]).toEqual([503, { error: 'rate_limited' }]);
		const net = await digErrorResponse(new DigFailure(503, 'discogs_unavailable'), db, fakeCookies(), 'search');
		expect([net.status, await net.json()]).toEqual([503, { error: 'discogs_unavailable' }]);
	});
	it('a non-Discogs error is a 500 unknown and logs only the stage and the error name', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const secret = 'D1_ERROR: oauth_token=SECRETTOKEN123 cookie=dl_session';
			const res = await digErrorResponse(new Error(secret), db, fakeCookies(), 'release');
			expect([res.status, await res.json()]).toEqual([500, { error: 'unknown' }]);
			expect(spy).toHaveBeenCalledTimes(1);
			const line = String(spy.mock.calls[0].join(' '));
			expect(line).toBe('[disclens:dig] release failed name=Error');
			expect(line).not.toContain('SECRET');
		} finally {
			spy.mockRestore();
		}
	});
});

describe('GET /api/release/[id]', () => {
	it('401 without a user and 400 for a non-numeric id', async () => {
		expect((await release(null, '1002')).status).toBe(401);
		for (const id of ['abc', '12x', '-1', '']) expect((await release(withToken, id)).status).toBe(400);
	});
	it('returns the release with price, status and other versions, and stores the price in the user currency', async () => {
		const res = await release(withToken, '1002');
		expect(res.status).toBe(200);
		const body = (await res.json()) as any;
		expect(body).toMatchObject({ lowestPrice: 210, numForSale: 5, currency: 'EUR', status: 'have' });
		expect(body.release).toMatchObject({ id: 1002, masterId: 50001, artist: 'Elektra Quartet', country: 'UK', format: 'LP' });
		expect(body.otherVersions.map((v: any) => [v.id, v.status])).toEqual([
			[910201, 'have-other'],
			[910203, 'have-other']
		]);
		const row = await db
			.prepare("SELECT lowest_price, num_for_sale FROM release_prices WHERE user_id = 5001 AND release_id = 1002")
			.first();
		expect(row).toEqual({ lowest_price: 210, num_for_sale: 5 });
	});
	it('a release without a master or price answers with null price and no versions', async () => {
		const body = (await (await release(withToken, '910401')).json()) as any;
		expect(body).toMatchObject({ lowestPrice: null, numForSale: 0, otherVersions: [], status: 'none' });
		const row = await db
			.prepare("SELECT lowest_price FROM release_prices WHERE user_id = 5001 AND release_id = 910401")
			.first();
		expect(row).toEqual({ lowest_price: null });
	});
	it('a failing versions call still returns the release with otherVersions []', async () => {
		const res = await release(withToken, '1002', { 'x-mock-discogs-fail': 'versions:1:500' });
		expect(res.status).toBe(200);
		expect(((await res.json()) as any).otherVersions).toEqual([]);
	});
	it('a failing release call maps to a short code; unknown ids are 404', async () => {
		const down = await release(withToken, '1002', { 'x-mock-discogs-status': '503' });
		expect([down.status, await down.json()]).toEqual([503, { error: 'discogs_unavailable' }]);
		expect((await release(withToken, '999999999')).status).toBe(404);
	});
	it('409 no_token outside mock mode', async () => {
		const res = await withoutMock(() => release(noToken, '1002'));
		expect([res.status, await res.json()]).toEqual([409, { error: 'no_token' }]);
	});
});

describe('offline and online agree for a release that is both owned and wanted (M1)', () => {
	it('the stored library holds one entry per release, so keying by releaseId loses nothing; both sides say "have"', async () => {
		const { entries } = (await (await library(withToken)).json()) as { entries: Array<{ releaseId: number; status: 'have' | 'want'; title: string; artist: string; masterId: number | null; year: number | null; thumb: string | null }> };
		// The IndexedDB store is keyed by releaseId: a later entry with the same key replaces the earlier one.
		const stored = [...new Map(entries.map((x) => [x.releaseId, x])).values()];
		expect(stored).toHaveLength(entries.length);
		expect(stored.find((x) => x.releaseId === 1002)?.status).toBe('have');
		expect(searchLocal(stored, 'golden orchestra').map((x) => [x.releaseId, x.status])).toEqual([[1002, 'have']]);
		const online = (await (await search(withToken, 'q=Golden%20Orchestra')).json()) as Array<{ id: number; status: string }>;
		expect(online.find((r) => r.id === 1002)?.status).toBe('have');
	});
});

describe('Garimpo queries stay small (F2)', () => {
	const request = new Request('http://localhost/x');
	it('a search matches in SQL: one D1 round trip for the match, three bound parameters, rows only for the results', async () => {
		const c = countingDb(db);
		const client = await digClientFor(env as never, c.db, 5001, request);
		const before = c.stats.trips; // reading the user for the token
		const found = await searchReleases(c.db, 5001, client, { q: 'Golden Orchestra' } as never);
		expect(found.map((r) => [r.id, r.status])).toEqual([
			[1002, 'have'],
			[910201, 'have-other'],
			[910202, 'none']
		]);
		expect(c.stats.trips - before).toBe(1);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(3);
		expect(c.stats.rows).toBeLessThanOrEqual(10);
	});
	it('the match query never binds more than three parameters, however many results', async () => {
		const c = countingDb(db);
		const many = Array.from({ length: 20 }, (_, i) => ({ id: 800000 + i, masterId: 900000 + i }));
		expect(await getMatchEntries(c.db, 5001, many)).toEqual([]);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(3);
		expect(c.stats.trips).toBe(1);
	});
	it('a release detail: the D1 work is the price write and one match query', async () => {
		const c = countingDb(db);
		const client = await digClientFor(env as never, c.db, 5001, request);
		const before = c.stats.trips;
		const detail = await getReleaseDetail(c.db, 5001, client, 'EUR', 1002);
		expect(detail.status).toBe('have');
		expect(c.stats.trips - before).toBe(2);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(5);
	});
});
