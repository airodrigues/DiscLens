// Server logic for the Garimpo (crate digging) endpoints. Relative imports only.
import { matchRelease, type LibraryEntry } from '../match';
import type { ReleaseDetail, ReleaseSummary, ReleaseWithStatus, User } from '../types';
import { digFailureLine } from './log';
import { flagReconnect, RECONNECT_BODY } from './db/users';
import { DiscogsError } from './discogs/errors';
import { toReleaseSummary } from './discogs/normalize';
import { toSearchSummary, toVersionSummary } from './discogs/search';

/** A failed Discogs call reduced to the short code and HTTP status the endpoints answer with. */
export class DigFailure extends Error {
	status: number;
	code: 'rate_limited' | 'discogs_unavailable' | 'unauthorized' | 'not_found' | 'no_token' | 'invalid';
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

/**
 * JSON answer for a failed dig request. `unauthorized` (the browser inferred that Discogs refused the token) flags the
 * account for reconnecting and answers 403 `reconnect_needed`; the session stays. Failures of the Discogs call arrive already mapped
 * (DigFailure); anything else (D1, a bug) is a 500 `unknown`, logged with its class name only.
 */
export async function digErrorResponse(
	err: unknown,
	db: D1Database,
	userId: number,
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
	if (f.code === 'unauthorized') {
		await flagReconnect(db, userId);
		return new Response(JSON.stringify(RECONNECT_BODY), { status: 403, headers: { 'content-type': 'application/json' } });
	}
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
	// Only callers that hold a Discogs 200 (the browser's signed call just worked, so the token is alive) get here: the same
	// round trip clears a reconnect flag that an inferred 401 may have set wrongly. A no-op (no write) when not flagged.
	const [entries] = await db.batch<LibraryRow>([
		db
			.prepare(
				`${ENTRY} WHERE r.user_id = ?1 AND (r.id IN (SELECT value FROM json_each(?2)) OR r.master_id IN (SELECT value FROM json_each(?3))) AND ${HELD}`
			)
			.bind(userId, JSON.stringify(ids), JSON.stringify(masters)),
		db.prepare('UPDATE users SET reconnect_needed_at = NULL WHERE id = ? AND reconnect_needed_at IS NOT NULL').bind(userId)
	]);
	return entries.results.map(toEntry);
}

const withStatus = (r: ReleaseSummary, library: LibraryEntry[]): ReleaseWithStatus => ({
	...r,
	status: matchRelease(r, library)
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Up to 50 results of a `/database/search` body the browser fetched (one record per result, invalid ones dropped),
 * matched against the user's library. Nothing is stored: results are not the user's records.
 */
export async function matchSearch(db: D1Database, userId: number, body: unknown): Promise<ReleaseWithStatus[]> {
	if (!isRecord(body)) throw new DigFailure(400, 'invalid');
	const results = Array.isArray(body.results) ? body.results.slice(0, 50) : [];
	const found = results.map(toSearchSummary).filter((r): r is ReleaseSummary => r !== null);
	const library = await getMatchEntries(db, userId, found);
	return found.map((r) => withStatus(r, library));
}

/**
 * The detail of one release from the `/releases/{id}` body (and, with a master, the `/masters/{id}/versions` body) the
 * browser fetched. The price is stored for the user only while their currency is still the one the browser signed
 * `curr_abbr` with; otherwise the detail is answered without a price (the page shows "updating…").
 */
export async function matchReleaseDetail(
	db: D1Database,
	user: User,
	id: number,
	releaseBody: unknown,
	versionsBody: unknown | null,
	currency: unknown
): Promise<ReleaseDetail> {
	if (!isRecord(releaseBody) || releaseBody.id !== id || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))
		throw new DigFailure(400, 'invalid');
	const release: ReleaseSummary = {
		...toReleaseSummary({ ...releaseBody, id }),
		country: typeof releaseBody.country === 'string' && releaseBody.country ? releaseBody.country : null
	};
	const price = typeof releaseBody.lowest_price === 'number' && Number.isFinite(releaseBody.lowest_price) ? releaseBody.lowest_price : null;
	// Without a valid num_for_sale (say, a body with only an id) there is no price to store: the stored one stays and the page shows "updating…".
	const hasPrice = typeof releaseBody.num_for_sale === 'number' && Number.isInteger(releaseBody.num_for_sale) && releaseBody.num_for_sale >= 0;
	const numForSale = hasPrice ? (releaseBody.num_for_sale as number) : 0;
	// The price is stored only for a release the user holds (collection or wantlist): a lookup of anything else
	// would leave a row nobody ever refreshes or prunes. It is answered either way.
	const stored = !hasPrice
		? null
		: await db
				.prepare(
					`INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at)
					 SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1 AND currency = ?6)
					   AND (EXISTS (SELECT 1 FROM collection_items WHERE user_id = ?1 AND release_id = ?2)
					     OR EXISTS (SELECT 1 FROM wants WHERE user_id = ?1 AND release_id = ?2))
					 ON CONFLICT(user_id, release_id) DO UPDATE SET lowest_price = excluded.lowest_price,
					   num_for_sale = excluded.num_for_sale, checked_at = excluded.checked_at`
				)
				.bind(user.id, id, price, numForSale, new Date().toISOString(), currency)
				.run();
	let kept = stored !== null && stored.meta.changes > 0;
	if (stored !== null && !kept) {
		// Nothing written: either the release is not the user's (answer the price anyway) or the currency changed meanwhile (do not).
		const row = await db
			.prepare(
				`SELECT currency, (EXISTS (SELECT 1 FROM collection_items WHERE user_id = ?1 AND release_id = ?2)
				   OR EXISTS (SELECT 1 FROM wants WHERE user_id = ?1 AND release_id = ?2)) AS held FROM users WHERE id = ?1`
			)
			.bind(user.id, id)
			.first<{ currency: string; held: number }>();
		kept = !!row && !row.held && row.currency === currency;
	}

	let versions: ReleaseSummary[] = [];
	if (release.masterId !== null && isRecord(versionsBody) && Array.isArray(versionsBody.versions)) {
		const masterId = release.masterId;
		versions = versionsBody.versions
			.slice(0, 5)
			.map((x) => toVersionSummary(x, release.artist, masterId))
			.filter((x): x is ReleaseSummary => x !== null && x.id !== id);
	}
	const library = await getMatchEntries(db, user.id, [release, ...versions]);
	return {
		release,
		lowestPrice: kept ? price : null,
		numForSale: kept ? numForSale : 0,
		currency,
		status: matchRelease(release, library),
		otherVersions: versions.map((x) => withStatus(x, library)),
		...(kept ? {} : { priceUpdating: true })
	};
}
