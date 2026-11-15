// Server logic for the Garimpo (crate digging) endpoints. Relative imports only.
import type { Cookies } from '@sveltejs/kit';
import { matchRelease, type LibraryEntry } from '../match';
import type { ReleaseDetail, ReleaseSummary, ReleaseWithStatus } from '../types';
import { getUserWithToken } from './db/users';
import { digFailureLine } from './log';
import { destroySession } from './session';
import { clientFor, DiscogsError, type DiscogsClient, type DiscogsEnv } from './discogs/client';
import { forcedMockFail, forcedMockStatus, mockActive } from './discogs/mock';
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
	const mock = mockActive(env);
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

interface LibraryRow {
	release_id: number;
	master_id: number | null;
	title: string;
	artist: string;
	year: number | null;
	thumb: string | null;
	status: 'have' | 'want';
}

const toEntry = (r: LibraryRow): LibraryEntry => ({
	releaseId: r.release_id,
	masterId: r.master_id,
	title: r.title,
	artist: r.artist,
	year: r.year,
	thumb: r.thumb,
	status: r.status
});

/**
 * Columns and status of a library row. One row per release: "have" wins when the user both owns and wants it, which is
 * what the online match answers (have > want) and what the offline copy, keyed by release id, must hold.
 */
const ENTRY = `SELECT r.id AS release_id, r.master_id, r.title, r.artist, r.year, r.thumb,
		CASE WHEN EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = ?1 AND c.release_id = r.id) THEN 'have' ELSE 'want' END AS status
	FROM releases r`;
const HELD = `(EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = ?1 AND c.release_id = r.id)
	OR EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ?1 AND w.release_id = r.id))`;

/** The user's whole library, one entry per release: the offline download (/api/library), the only query meant to return it all. */
export async function getLibrary(db: D1Database, userId: number): Promise<LibraryEntry[]> {
	const { results } = await db
		.prepare(
			`${ENTRY} WHERE r.user_id = ?1 AND r.id IN (SELECT release_id FROM collection_items WHERE user_id = ?1 UNION SELECT release_id FROM wants WHERE user_id = ?1)
			 ORDER BY r.id`
		)
		.bind(userId)
		.all<LibraryRow>();
	return results.map(toEntry);
}

/**
 * The library entries that can change how the given releases match: the user's entries for those very releases and for
 * any release of the same masters. One statement, three bound parameters (the ids travel as JSON), at most as many rows
 * as the user holds of those releases and their masters.
 */
export async function getMatchEntries(
	db: D1Database,
	userId: number,
	releases: Array<{ id: number; masterId: number | null }>
): Promise<LibraryEntry[]> {
	if (releases.length === 0) return [];
	const ids = [...new Set(releases.map((r) => r.id))];
	const masters = [...new Set(releases.flatMap((r) => (r.masterId === null ? [] : [r.masterId])))];
	const { results } = await db
		.prepare(
			`${ENTRY} WHERE r.user_id = ?1 AND (r.id IN (SELECT value FROM json_each(?2)) OR r.master_id IN (SELECT value FROM json_each(?3))) AND ${HELD}`
		)
		.bind(userId, JSON.stringify(ids), JSON.stringify(masters))
		.all<LibraryRow>();
	return results.map(toEntry);
}

const withStatus = (r: ReleaseSummary, library: LibraryEntry[]): ReleaseWithStatus => ({
	...r,
	status: matchRelease(r, library)
});

/** Up to 20 results of `/database/search`. Nothing is stored: results are not the user's records. */
export async function searchReleases(
	db: D1Database,
	userId: number,
	client: DiscogsClient,
	params: SearchParams
): Promise<ReleaseWithStatus[]> {
	const data = await discogs<{ results?: unknown[] }>(client, '/database/search', {
		type: 'release',
		per_page: 20,
		...params
	});
	const found = (data.results ?? []).map(toSearchSummary).filter((r): r is ReleaseSummary => r !== null);
	const library = await getMatchEntries(db, userId, found);
	return found.map((r) => withStatus(r, library));
}

/** At most 2 Discogs calls: the release (priced in the user's currency) and, with a master, its first versions. */
export async function getReleaseDetail(
	db: D1Database,
	userId: number,
	client: DiscogsClient,
	currency: string,
	id: number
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
			`INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(user_id, release_id) DO UPDATE SET lowest_price = excluded.lowest_price,
			   num_for_sale = excluded.num_for_sale, checked_at = excluded.checked_at`
		)
		.bind(userId, id, lowestPrice, numForSale, new Date().toISOString())
		.run();

	let versions: ReleaseSummary[] = [];
	if (release.masterId !== null) {
		const masterId = release.masterId;
		try {
			const v = await discogs<{ versions?: unknown[] }>(client, `/masters/${masterId}/versions`, { per_page: 5 });
			versions = (v.versions ?? [])
				.map((x) => toVersionSummary(x, release.artist, masterId))
				.filter((x): x is ReleaseSummary => x !== null && x.id !== id);
		} catch {
			// "Other versions" is a nice-to-have: the release itself still answers.
		}
	}
	const library = await getMatchEntries(db, userId, [release, ...versions]);
	return {
		release,
		lowestPrice,
		numForSale,
		currency,
		status: matchRelease(release, library),
		otherVersions: versions.map((x) => withStatus(x, library))
	};
}
