import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { encrypt } from '../../src/lib/server/crypto';
import { DigFailure, digErrorResponse, getMatchEntries, matchReleaseDetail, matchSearch } from '../../src/lib/server/dig';
import { answerMockUrl } from '../../src/lib/server/discogs/mock';
import { searchLocal } from '../../src/lib/offline/library';
import { countingDb } from './counting-db';
import { DiscogsError } from './support/discogs-client';
import { needsReconnect } from '../../src/lib/server/db/users';
import { createSession, SESSION_COOKIE } from '../../src/lib/server/session';
import { GET as getLibrary } from '../../src/routes/api/library/+server';
import { POST as postRelease } from '../../src/routes/api/release/[id]/match/+server';
import { POST as postSearch } from '../../src/routes/api/search/match/+server';
import { fakeCookies, migrate, TEST_KEY_B64 } from './helpers';

const db = env.DB;
const e = env as unknown as Record<string, string | undefined>;
const base = 'http://localhost:4173/disclens/api';
// User 5001 has a (fake) token and the currency EUR; 5002 has no token.
const withToken = { id: 5001, username: 'tok', currency: 'EUR', locale: 'pt' as const };
const noToken = { id: 5002, username: 'plain', currency: 'BRL', locale: 'pt' as const };
const saved = { mock: e.DISCOGS_MOCK, allow: e.ALLOW_MOCK, key: e.TOKEN_ENC_KEY };

type User = typeof withToken | null;

const origin = 'http://localhost:4173';
const jsonHeaders = { 'content-type': 'application/json', origin };

/** What the browser gets back from the (mock) Discogs for one signed URL. */
async function discogsAnswer(path: string, query: Record<string, string | number> = {}): Promise<{ status: number; body: unknown }> {
	const u = new URL(`https://api.discogs.com${path}`);
	for (const [k, v] of Object.entries(query)) u.searchParams.set(k, String(v));
	const res = await answerMockUrl(u);
	return { status: res.status, body: res.status === 200 ? await res.json() : null };
}

async function postMatch(user: User, route: 'search' | 'release', id: string, payload: unknown, cookies = fakeCookies(), headers: Record<string, string> = jsonHeaders) {
	const url = new URL(`${base}/${route === 'search' ? 'search/match' : `release/${id}/match`}`);
	const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
	const event = { locals: { user }, cookies, params: { id }, request: new Request(url, { method: 'POST', headers, body: text }), url };
	return route === 'search'
		? await postSearch(event as unknown as Parameters<typeof postSearch>[0])
		: await postRelease(event as unknown as Parameters<typeof postRelease>[0]);
}

/** The browser's whole Garimpo search: Discogs answer, then the match post. */
async function search(user: User, term: { q?: string; barcode?: string }, cookies = fakeCookies()) {
	const answer = await discogsAnswer('/database/search', { type: 'release', per_page: 20, ...term });
	return postMatch(user, 'search', '', answer, cookies);
}
/** The browser's whole detail: release, versions (when it has a master), then the match post. */
async function release(user: User, id: string, extra: Record<string, unknown> = {}, currency = user?.currency ?? 'BRL') {
	const rel = await discogsAnswer(`/releases/${id}`, { curr_abbr: currency });
	const masterId = (rel.body as { master_id?: number } | null)?.master_id;
	const versions = masterId ? (await discogsAnswer(`/masters/${masterId}/versions`, { per_page: 5 })).body : null;
	return postMatch(user, 'release', id, { release: rel.body, versions, currency, ...extra });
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

describe('POST /api/search/match', () => {
	it('401 without a user', async () => {
		expect((await search(null, { q: 'golden' })).status).toBe(401);
	});
	it('403 for another origin and 413 for a body over 1 MB, before anything is parsed', async () => {
		const foreign = await postMatch(withToken, 'search', '', { status: 200, body: {} }, fakeCookies(), { ...jsonHeaders, origin: 'https://evil.example' });
		expect(foreign.status).toBe(403);
		const big = await postMatch(withToken, 'search', '', 'x'.repeat(1024 * 1024 + 1));
		expect([big.status, await big.json()]).toEqual([413, { error: 'too_large' }]);
	});
	it('400 invalid for a body that is not a Discogs answer', async () => {
		for (const payload of ['not json', {}, { status: 200 }, { status: 200, body: [] }, { status: 200, body: 'x' }, { status: 500, body: null }]) {
			const res = await postMatch(withToken, 'search', '', payload);
			expect([res.status, await res.json()], JSON.stringify(payload)).toEqual([400, { error: 'invalid' }]);
		}
	});
	it('matches results against the library', async () => {
		const res = await search(withToken, { q: 'Golden Orchestra' });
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
		expect(((await (await search(withToken, { barcode: '7891234567895' })).json()) as unknown[]).length).toBe(1);
		expect(await (await search(withToken, { q: 'zzzz nothing' })).json()).toEqual([]);
	});
	it('keeps at most 50 results and drops the ones without a release id', async () => {
		const results = [{ title: 'No id' }, ...Array.from({ length: 70 }, (_, i) => ({ id: 700000 + i, title: `A - B${i}` }))];
		const res = await postMatch(withToken, 'search', '', { status: 200, body: { results } });
		const body = (await res.json()) as unknown[];
		expect(body.length).toBeLessThanOrEqual(50);
		expect(body.length).toBeGreaterThan(0);
	});
	it('stores nothing from search results', async () => {
		await search(withToken, { q: 'kilo kane' });
		const n = await db.prepare('SELECT COUNT(*) AS n FROM releases WHERE id IN (910101, 910102)').first<{ n: number }>();
		expect(n?.n).toBe(0);
	});
	it('a user without a token matches like anyone', async () => {
		expect((await search(noToken, { q: 'golden orchestra' })).status).toBe(200);
	});
	it('a Discogs 401 reported by the browser flags the account for reconnecting and keeps the session', async () => {
		const cookies = fakeCookies();
		await createSession(db, 5001, cookies);
		const res = await postMatch(withToken, 'search', '', { status: 401, body: null }, cookies);
		expect([res.status, await res.json()]).toEqual([403, { error: 'reconnect_needed' }]);
		expect(cookies.jar.has(SESSION_COOKIE)).toBe(true);
		expect((await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = 5001').first<{ n: number }>())?.n).toBe(1);
		expect(await needsReconnect(db, 5001)).toBe(true);
		await db.prepare('UPDATE users SET reconnect_needed_at = NULL WHERE id = 5001').run();
	});
});

describe('a Discogs 200 proves the token works', () => {
	const flag = () => db.prepare("UPDATE users SET reconnect_needed_at = '2026-11-15T00:00:00Z' WHERE id = 5001").run();
	it('a search match with status 200 clears the reconnect flag', async () => {
		await flag();
		const answer = await discogsAnswer('/database/search', { type: 'release', per_page: 20, q: 'Golden Orchestra' });
		const res = await postMatch(withToken, 'search', '', { status: 200, body: answer.body });
		expect(res.status).toBe(200);
		expect(await needsReconnect(db, 5001)).toBe(false);
	});
	it('a release match with status 200 clears it, and a 401 sets it again', async () => {
		await flag();
		const rel = await discogsAnswer('/releases/1002');
		expect((await postMatch(withToken, 'release', '1002', { release: rel.body, versions: null, currency: 'USD' })).status).toBe(200);
		expect(await needsReconnect(db, 5001)).toBe(false);
		expect((await postMatch(withToken, 'release', '1002', { status: 401 })).status).toBe(403);
		expect(await needsReconnect(db, 5001)).toBe(true);
		await db.prepare('UPDATE users SET reconnect_needed_at = NULL WHERE id = 5001').run();
	});
	it('an unflagged account is not written to, and the shell stops showing the notice once cleared', async () => {
		const { getShell } = await import('../../src/lib/server/db/library');
		await flag();
		expect((await getShell(db, 5001)).reconnectNeeded).toBe(true);
		const answer = await discogsAnswer('/database/search', { type: 'release', per_page: 20, q: 'Golden Orchestra' });
		await postMatch(withToken, 'search', '', { status: 200, body: answer.body });
		expect((await getShell(db, 5001)).reconnectNeeded).toBe(false);
		const c = countingDb(db);
		await matchSearch(c.db, 5001, answer.body);
		expect(c.stats.trips).toBe(1);
	});
});

describe('error mapping', () => {
	it('429 -> 503 rate_limited and a failed Discogs call -> 503 discogs_unavailable', async () => {
		const limited = await digErrorResponse(new DiscogsError(429, 'x'), db, 5001, 'search');
		expect([limited.status, await limited.json()]).toEqual([503, { error: 'rate_limited' }]);
		const net = await digErrorResponse(new DigFailure(503, 'discogs_unavailable'), db, 5001, 'search');
		expect([net.status, await net.json()]).toEqual([503, { error: 'discogs_unavailable' }]);
	});
	it('a non-Discogs error is a 500 unknown and logs only the stage and the error name', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const secret = 'D1_ERROR: oauth_token=SECRETTOKEN123 cookie=dl_session';
			const res = await digErrorResponse(new Error(secret), db, 5001, 'release');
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

describe('POST /api/release/[id]/match', () => {
	it('401 without a user, 403 for another origin, and 400 for a bad id', async () => {
		expect((await release(null, '1002')).status).toBe(401);
		const foreign = await postMatch(withToken, 'release', '1002', {}, fakeCookies(), { ...jsonHeaders, origin: 'https://evil.example' });
		expect(foreign.status).toBe(403);
		for (const id of ['abc', '12x', '-1', '0']) expect((await release(withToken, id)).status).toBe(400);
	});
	it('413 for a body over 1 MB', async () => {
		expect((await postMatch(withToken, 'release', '1002', 'x'.repeat(1024 * 1024 + 1))).status).toBe(413);
	});
	it('returns the release with price, status and other versions, and stores the price for the user', async () => {
		const res = await release(withToken, '1002');
		expect(res.status).toBe(200);
		const body = (await res.json()) as any;
		expect(body).toMatchObject({ lowestPrice: 210, numForSale: 5, currency: 'EUR', status: 'have' });
		expect(body.priceUpdating).toBeUndefined();
		expect(body.release).toMatchObject({ id: 1002, masterId: 50001, artist: 'Elektra Quartet', country: 'UK', format: 'LP' });
		expect(body.otherVersions.map((v: any) => [v.id, v.status])).toEqual([
			[910201, 'have-other'],
			[910203, 'have-other']
		]);
		const row = await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE user_id = 5001 AND release_id = 1002').first();
		expect(row).toEqual({ lowest_price: 210, num_for_sale: 5 });
	});
	it('a release without a master or price answers with null price and no versions', async () => {
		const body = (await (await release(withToken, '910401')).json()) as any;
		expect(body).toMatchObject({ lowestPrice: null, numForSale: 0, otherVersions: [], status: 'none' });
		expect(await db.prepare('SELECT lowest_price FROM release_prices WHERE user_id = 5001 AND release_id = 910401').first()).toBeNull();
	});
	it('without the versions body the release still answers, with otherVersions []', async () => {
		const res = await release(withToken, '1002', { versions: null });
		expect(res.status).toBe(200);
		expect(((await res.json()) as any).otherVersions).toEqual([]);
	});
	it('a release body with only an id never overwrites a stored price: answered as "updating…"', async () => {
		await release(withToken, '1002'); // stores 210 / 5
		const res = await postMatch(withToken, 'release', '1002', { release: { id: 1002, title: 'x', artists: [] }, versions: null, currency: 'EUR' });
		const body = (await res.json()) as any;
		expect(res.status).toBe(200);
		expect(body).toMatchObject({ lowestPrice: null, priceUpdating: true });
		expect(await db.prepare('SELECT lowest_price, num_for_sale FROM release_prices WHERE user_id = 5001 AND release_id = 1002').first()).toEqual({ lowest_price: 210, num_for_sale: 5 });
	});
	it('a release body whose id is not the requested one is invalid and stores nothing', async () => {
		await db.prepare('DELETE FROM release_prices WHERE user_id = 5001 AND release_id IN (1002, 2001)').run();
		const other = await discogsAnswer('/releases/1002', { curr_abbr: 'EUR' });
		const res = await postMatch(withToken, 'release', '2001', { release: other.body, versions: null, currency: 'EUR' });
		expect([res.status, await res.json()]).toEqual([400, { error: 'invalid' }]);
		for (const forged of [null, 'x', [], { lowest_price: 1 }]) {
			const r = await postMatch(withToken, 'release', '2001', { release: forged, versions: null, currency: 'EUR' });
			expect(r.status).toBe(400);
		}
		expect((await db.prepare('SELECT COUNT(*) AS n FROM release_prices WHERE release_id IN (1002, 2001)').first<{ n: number }>())?.n).toBe(0);
	});
	it('the price stored for one user is invisible to another', async () => {
		await db.prepare('DELETE FROM release_prices WHERE release_id = 1002').run();
		await release(withToken, '1002');
		const mine = await db.prepare('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = 5001 AND release_id = 1002').first<{ n: number }>();
		const theirs = await db.prepare('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = 5002 AND release_id = 1002').first<{ n: number }>();
		expect([mine?.n, theirs?.n]).toEqual([1, 0]);
	});
	it('currency race: a price fetched in another currency than the user has now is not stored nor shown', async () => {
		await db.prepare('DELETE FROM release_prices WHERE user_id = 5001 AND release_id = 1002').run();
		const res = await release(withToken, '1002', {}, 'USD'); // the user is EUR in the database
		const body = (await res.json()) as any;
		expect(res.status).toBe(200);
		expect(body).toMatchObject({ lowestPrice: null, priceUpdating: true, status: 'have' });
		expect((await db.prepare('SELECT COUNT(*) AS n FROM release_prices WHERE user_id = 5001 AND release_id = 1002').first<{ n: number }>())?.n).toBe(0);
	});
	it('a currency that is not three capital letters is invalid', async () => {
		const rel = await discogsAnswer('/releases/1002');
		const res = await postMatch(withToken, 'release', '1002', { release: rel.body, versions: null, currency: 'euro' });
		expect(res.status).toBe(400);
	});
	it('a Discogs 401 reported by the browser flags the account for reconnecting and keeps the session', async () => {
		const cookies = fakeCookies();
		await createSession(db, 5001, cookies);
		const res = await postMatch(withToken, 'release', '1002', { status: 401 }, cookies);
		expect([res.status, await res.json()]).toEqual([403, { error: 'reconnect_needed' }]);
		expect(cookies.jar.has(SESSION_COOKIE)).toBe(true);
		expect(await needsReconnect(db, 5001)).toBe(true);
		await db.prepare('UPDATE users SET reconnect_needed_at = NULL WHERE id = 5001').run();
	});
	it('stores the price only for a release in the collection or wantlist; any other is answered without being stored', async () => {
		const body = (await (await release(withToken, '910401')).json()) as any;
		expect(body.priceUpdating).toBeUndefined();
		expect(body).toMatchObject({ lowestPrice: null, numForSale: 0 }); // this fixture has no price
		expect(await db.prepare('SELECT 1 FROM release_prices WHERE user_id = 5001 AND release_id = 910401').first()).toBeNull();
		const rel = await discogsAnswer('/releases/910401');
		const priced = { ...(rel.body as object), lowest_price: 7.5, num_for_sale: 4 };
		const res = await postMatch(withToken, 'release', '910401', { release: priced, versions: null, currency: 'EUR' });
		const out = (await res.json()) as any;
		expect(out).toMatchObject({ lowestPrice: 7.5, numForSale: 4 });
		expect(out.priceUpdating).toBeUndefined();
		expect(await db.prepare('SELECT 1 FROM release_prices WHERE user_id = 5001 AND release_id = 910401').first()).toBeNull();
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
		const online = (await (await search(withToken, { q: 'Golden Orchestra' })).json()) as Array<{ id: number; status: string }>;
		expect(online.find((r) => r.id === 1002)?.status).toBe('have');
	});
});

describe('Garimpo queries stay small (F2)', () => {
	it('a search matches in SQL: one D1 round trip for the match, three bound parameters, rows only for the results', async () => {
		const c = countingDb(db);
		const answer = await discogsAnswer('/database/search', { type: 'release', per_page: 20, q: 'Golden Orchestra' });
		const found = await matchSearch(c.db, 5001, answer.body);
		expect(found.map((r) => [r.id, r.status])).toEqual([
			[1002, 'have'],
			[910201, 'have-other'],
			[910202, 'none']
		]);
		expect(c.stats.trips).toBe(1);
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
		const rel = await discogsAnswer('/releases/1002', { curr_abbr: 'EUR' });
		const versions = await discogsAnswer('/masters/50001/versions', { per_page: 5 });
		const detail = await matchReleaseDetail(c.db, withToken as never, 1002, rel.body, versions.body, 'EUR');
		expect(detail.status).toBe('have');
		expect(c.stats.trips).toBe(2);
		expect(c.stats.maxBinds).toBeLessThanOrEqual(6);
	});
});

describe('matchSearch result cap', () => {
	it('keeps up to 50 results', async () => {
		const results = Array.from({ length: 60 }, (_, i) => ({ id: 810000 + i, type: 'release', title: `A - T${i}`, master_id: 0 }));
		const found = await matchSearch(db, 5001, { results });
		expect(found).toHaveLength(50);
	});
});
