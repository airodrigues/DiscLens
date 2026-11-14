// Server logic for the Garimpo (crate digging) endpoints. Relative imports only.
import type { Cookies } from '@sveltejs/kit';
import { matchRelease, type LibraryEntry } from '../match';
import type { ReleaseDetail, ReleaseSummary, ReleaseWithStatus } from '../types';
import { getUserWithToken } from './db/users';
import { digFailureLine } from './log';
import { destroySession } from './session';
import { clientFor, DiscogsError, type DiscogsClient, type DiscogsEnv } from './discogs/client';
import { forcedMockFail, forcedMockStatus } from './discogs/mock';
import { toReleaseSummary } from './discogs/normalize';
import { toSearchSummary, toVersionSummary, type SearchParams } from './discogs/search';

/** A failed Discogs call reduced to the short code and HTTP status the endpoints answer with. */
export class DigFailure extends Error {
	status: number;
	code: 'rate_limited' | 'discogs_unavailable' | 'unauthorized' | 'not_found' | 'no_token';
	constructor(status: number, code: DigFailure['code']) {
		super(code);
		this.name = 'DigFailure';
		this.status = status;
		this.code = code;
	}
}

/** Maps an error thrown by a Discogs call to a DigFailure; anything but a DiscogsError there is a network failure. */
export function toFailure(err: unknown): DigFailure {
	if (err instanceof DigFailure) return err;
	if (err instanceof DiscogsError) {
		if (err.status === 401) return new DigFailure(401, 'unauthorized');
		if (err.status === 404) return new DigFailure(404, 'not_found');
		if (err.status === 429) return new DigFailure(503, 'rate_limited');
	}
	return new DigFailure(503, 'discogs_unavailable');
}

async function discogs<T>(client: DiscogsClient, path: string, query?: Record<string, string | number>): Promise<T> {
	try {
		return (await client.get<T>(path, query)).data;
	} catch (err) {
		throw toFailure(err);
	}
}

/**
 * The Discogs client for the logged-in user. Price and search calls must use the user's own token (under
 * app-key auth Discogs ignores `curr_abbr`). A user without a stored token (the dev-fallback seed users) gets
 * `no_token`, except in mock mode (DISCOGS_MOCK=1): there the fixture-backed client needs no token, which
 * lets e2e run Garimpo against seed user 1's collection and wantlist.
 */
export async function digClientFor(
	env: DiscogsEnv,
	db: D1Database,
	userId: number,
	request: Request
): Promise<DiscogsClient> {
	const row = await getUserWithToken(db, userId);
	const mock = env.DISCOGS_MOCK === '1';
	if (!row?.tokenEnc && !mock) throw new DigFailure(409, 'no_token');
	// Test-only failure injection; only honored in mock mode.
	const mockStatus = forcedMockStatus(env.DISCOGS_MOCK, request.headers.get('x-mock-discogs-status'));
	const mockFail = forcedMockFail(env.DISCOGS_MOCK, request.headers.get('x-mock-discogs-fail'));
	return clientFor(env, row?.tokenEnc ? { tokenEnc: row.tokenEnc } : undefined, { mockStatus, mockFail });
}

/**
 * JSON answer for a failed dig request. `unauthorized` (Discogs revoked the token) also ends the session; the
 * page then navigates to the landing URL with ?auth=expired. Failures of the Discogs call arrive already mapped
 * (DigFailure); anything else (D1, a bug) is a 500 `unknown`, logged with its class name only.
 */
export async function digErrorResponse(
	err: unknown,
	db: D1Database,
	cookies: Cookies,
	stage: 'search' | 'release'
): Promise<Response> {
	const f = err instanceof DigFailure || err instanceof DiscogsError ? toFailure(err) : undefined;
	if (!f) {
		console.error(digFailureLine(stage, err));
		return new Response(JSON.stringify({ error: 'unknown' }), {
			status: 500,
			headers: { 'content-type': 'application/json' }
		});
	}
	if (f.code === 'unauthorized') await destroySession(db, cookies);
	return new Response(JSON.stringify({ error: f.code }), {
		status: f.status,
		headers: { 'content-type': 'application/json' }
	});
}

/** The user's collection and wantlist from D1: one entry per distinct release per status. */
export async function getLibrary(db: D1Database, userId: number): Promise<LibraryEntry[]> {
	const { results } = await db
		.prepare(
			`SELECT r.id AS release_id, r.master_id, r.title, r.artist, r.year, r.thumb, 'have' AS status
			 FROM releases r WHERE r.id IN (SELECT release_id FROM collection_items WHERE user_id = ?1)
			 UNION ALL
			 SELECT r.id, r.master_id, r.title, r.artist, r.year, r.thumb, 'want'
			 FROM releases r WHERE r.id IN (SELECT release_id FROM wants WHERE user_id = ?1)
			 ORDER BY 1, 6`
		)
		.bind(userId)
		.all<{
			release_id: number;
			master_id: number | null;
			title: string;
			artist: string;
			year: number | null;
			thumb: string | null;
			status: 'have' | 'want';
		}>();
	return results.map((r) => ({
		releaseId: r.release_id,
		masterId: r.master_id,
		title: r.title,
		artist: r.artist,
		year: r.year,
		thumb: r.thumb,
		status: r.status
	}));
}

const withStatus = (r: ReleaseSummary, library: LibraryEntry[]): ReleaseWithStatus => ({
	...r,
	status: matchRelease(r, library)
});

/** Up to 20 results of `/database/search`. Nothing is stored: results are not the user's records. */
export async function searchReleases(
	client: DiscogsClient,
	params: SearchParams,
	library: LibraryEntry[]
): Promise<ReleaseWithStatus[]> {
	const data = await discogs<{ results?: unknown[] }>(client, '/database/search', {
		type: 'release',
		per_page: 20,
		...params
	});
	return (data.results ?? [])
		.map(toSearchSummary)
		.filter((r): r is ReleaseSummary => r !== null)
		.map((r) => withStatus(r, library));
}

/** At most 2 Discogs calls: the release (priced in the user's currency) and, with a master, its first versions. */
export async function getReleaseDetail(
	db: D1Database,
	client: DiscogsClient,
	currency: string,
	id: number,
	library: LibraryEntry[]
): Promise<ReleaseDetail> {
	const data = await discogs<Record<string, unknown>>(client, `/releases/${id}`, { curr_abbr: currency });
	const release: ReleaseSummary = {
		...toReleaseSummary({ ...data, id }),
		country: typeof data.country === 'string' && data.country ? data.country : null
	};
	const lowestPrice = typeof data.lowest_price === 'number' ? data.lowest_price : null;
	const numForSale = typeof data.num_for_sale === 'number' ? data.num_for_sale : 0;
	await db
		.prepare(
			`INSERT INTO release_prices (release_id, currency, lowest_price, num_for_sale, checked_at) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(release_id, currency) DO UPDATE SET lowest_price = excluded.lowest_price,
			   num_for_sale = excluded.num_for_sale, checked_at = excluded.checked_at`
		)
		.bind(id, currency, lowestPrice, numForSale, new Date().toISOString())
		.run();

	let otherVersions: ReleaseWithStatus[] = [];
	if (release.masterId !== null) {
		const masterId = release.masterId;
		try {
			const v = await discogs<{ versions?: unknown[] }>(client, `/masters/${masterId}/versions`, { per_page: 5 });
			otherVersions = (v.versions ?? [])
				.map((x) => toVersionSummary(x, release.artist, masterId))
				.filter((x): x is ReleaseSummary => x !== null && x.id !== id)
				.map((x) => withStatus(x, library));
		} catch {
			// "Other versions" is a nice-to-have: the release itself still answers.
		}
	}
	return { release, lowestPrice, numForSale, currency, status: matchRelease(release, library), otherVersions };
}
