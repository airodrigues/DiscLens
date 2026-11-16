// Background work for one user (pressing countries and marketplace prices). The Worker never calls Discogs: nextWork
// picks what is due and signs one /releases/{id} URL per task; the browser fetches them; applyWork validates what comes
// back and stores it. Every query is scoped to the user and each function makes at most one db.batch().
import { FRESH_MS } from '../freshness';
import type { User } from '../types';
import type { DiscogsQuery } from './discogs/sign';

export type WorkKind = 'enrich' | 'price';

export interface WorkTask {
	kind: WorkKind;
	releaseId: number;
	url: string;
	/** The `curr_abbr` the URL was signed with: it must come back with the result (see applyWork). */
	currency: string;
}
export interface WorkResult {
	kind: WorkKind;
	releaseId: number;
	status: number;
	body: unknown;
	currency: string;
}

/** A wanted release is due when its price is older than this (or missing): one hour under the six-hour display limit (FRESH_MS). */
export const WANT_DUE_MS = FRESH_MS - 3_600_000;
/** A collection price older than this many days is refreshed (lowest priority). */
export const STALE_PRICE_DAYS = 7;
export const MAX_RESULTS = 5;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MAX_BACKOFF_HOURS = 24;

/** True for a release of the user (`?1`) whose fetch failed recently and is not due again yet (`?2` is now). */
const backedOff = (release: string) =>
	`EXISTS (SELECT 1 FROM fetch_backoff b WHERE b.user_id = ?1 AND b.release_id = ${release} AND b.retry_after > ?2)`;

/**
 * The next releases to fetch, in priority order: 1 releases without `enriched_at` (their pressing country), 2 wants
 * whose price is missing or older than WANT_DUE_MS, 3 collection releases never priced, 4 collection prices older than
 * STALE_PRICE_DAYS. Pairs in backoff are left out. `?1` user, `?2` now, `?3` limit, `?4` want cutoff, `?5` stale cutoff.
 * Every query starts from the user's own rows (primary keys / the user's enriched index).
 */
function selects(db: D1Database, userId: number, now: Date, limit: number): { first: D1PreparedStatement[]; rest: () => D1PreparedStatement[] } {
	const at = now.toISOString();
	const wantBefore = new Date(now.getTime() - WANT_DUE_MS).toISOString();
	const staleBefore = new Date(now.getTime() - STALE_PRICE_DAYS * DAY_MS).toISOString();
	const bind = (sql: string, ...extra: unknown[]) => db.prepare(sql).bind(userId, at, limit, ...extra);
	const queries = [
		() =>
			bind(
			`SELECT r.id AS release_id FROM releases r INDEXED BY idx_releases_user_enriched
			 WHERE r.user_id = ?1 AND r.enriched_at IS NULL AND NOT ${backedOff('r.id')}
			   AND (EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = ?1 AND c.release_id = r.id)
			     OR EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ?1 AND w.release_id = r.id))
			 ORDER BY r.id LIMIT ?3`
		),
		() =>
			bind(
			`SELECT w.release_id AS release_id FROM wants w
			 LEFT JOIN release_prices rp ON rp.user_id = w.user_id AND rp.release_id = w.release_id
			 WHERE w.user_id = ?1 AND (rp.checked_at IS NULL OR rp.checked_at < ?4) AND NOT ${backedOff('w.release_id')}
			 ORDER BY rp.checked_at IS NOT NULL, rp.checked_at, w.release_id LIMIT ?3`,
			wantBefore
		),
		() =>
			bind(
			`SELECT DISTINCT ci.release_id AS release_id FROM collection_items ci
			 WHERE ci.user_id = ?1
			   AND NOT EXISTS (SELECT 1 FROM release_prices rp WHERE rp.user_id = ci.user_id AND rp.release_id = ci.release_id)
			   AND NOT ${backedOff('ci.release_id')}
			 ORDER BY ci.release_id LIMIT ?3`
		),
		() =>
			bind(
			`SELECT DISTINCT ci.release_id AS release_id, rp.checked_at AS checked_at FROM collection_items ci
			 JOIN release_prices rp ON rp.user_id = ci.user_id AND rp.release_id = ci.release_id
			 WHERE ci.user_id = ?1 AND rp.checked_at < ?4 AND NOT ${backedOff('ci.release_id')}
			 ORDER BY rp.checked_at, ci.release_id LIMIT ?3`,
			staleBefore
		)
	];
	// P1 and P2 are cheap (index-driven by the user's own rows). P3 and P4 walk the whole collection: they only run when
	// P1 and P2 together did not fill the batch.
	return { first: queries.slice(0, 2).map((q) => q()), rest: () => queries.slice(2).map((q) => q()) };
}

/** The longest the browser is told to sleep when nothing is due: a finished sync or a newly opened tab wakes it earlier. */
export const MAX_IDLE_MS = HOUR_MS;

export interface NextWork {
	tasks: WorkTask[];
	/** ISO instant of the earliest moment something can become due (a want's price turns 5 h old, a backoff ends), at most MAX_IDLE_MS ahead. */
	nextAt: string;
}

/**
 * Up to `limit` due tasks (none when nothing is due), each with a signed `/releases/{id}` URL in the user's currency, and
 * the instant the browser should ask again. P1/P2 are cheap (the user's unenriched index and wantlist). The P3/P4 scans
 * walk the whole collection, so they run only when P1/P2 left room AND the last scan that found nothing is over
 * (`users.work_scan_after`, set to at most an hour ahead and cleared by a sync); an idle user therefore costs two small
 * batches per poll instead of a full-collection scan.
 */
export async function nextWork(
	db: D1Database,
	user: User,
	signer: (path: string, query: DiscogsQuery) => Promise<string>,
	limit = MAX_RESULTS,
	now: Date = new Date()
): Promise<NextWork> {
	const kinds: WorkKind[] = ['enrich', 'price', 'price', 'price'];
	const { first, rest } = selects(db, user.id, now, limit);
	const picked = new Map<number, WorkKind>();
	const take = (sets: Array<{ results: Array<{ release_id: number }> }>, offset: number) =>
		sets.forEach((set, i) => {
			for (const row of set.results) if (picked.size < limit && !picked.has(row.release_id)) picked.set(row.release_id, kinds[offset + i]);
		});
	const at = now.toISOString();
	const wantBefore = new Date(now.getTime() - WANT_DUE_MS).toISOString();
	let nextMs = now.getTime() + MAX_IDLE_MS;
	take(await db.batch<{ release_id: number }>(first), 0);
	if (picked.size < limit) {
		const [scan, want, back] = await db.batch<{ v: string | null }>([
			db.prepare('SELECT work_scan_after AS v FROM users WHERE id = ?').bind(user.id),
			db
				.prepare(
					`SELECT MIN(rp.checked_at) AS v FROM wants w CROSS JOIN release_prices rp ON rp.user_id = w.user_id AND rp.release_id = w.release_id
					 WHERE w.user_id = ?1 AND rp.checked_at >= ?2`
				)
				.bind(user.id, wantBefore),
			db.prepare('SELECT MIN(retry_after) AS v FROM fetch_backoff WHERE user_id = ?1 AND retry_after > ?2').bind(user.id, at)
		]);
		const wantAt = want.results[0]?.v;
		if (wantAt) nextMs = Math.min(nextMs, new Date(wantAt).getTime() + WANT_DUE_MS);
		const backAt = back.results[0]?.v;
		if (backAt) nextMs = Math.min(nextMs, new Date(backAt).getTime());
		const scanAfter = scan.results[0]?.v;
		if (!scanAfter || scanAfter <= at) {
			take(await db.batch<{ release_id: number }>(rest()), 2);
			// Nothing in the whole collection is due: do not scan again before the earliest backoff end (at most an hour).
			if (picked.size === 0) {
				const resume = backAt ? Math.min(new Date(backAt).getTime(), now.getTime() + MAX_IDLE_MS) : now.getTime() + MAX_IDLE_MS;
				await db.prepare('UPDATE users SET work_scan_after = ? WHERE id = ?').bind(new Date(resume).toISOString(), user.id).run();
			}
		}
	}
	const tasks = await Promise.all(
		[...picked].map(async ([releaseId, kind]) => ({
			kind,
			releaseId,
			currency: user.currency,
			url: await signer(`/releases/${releaseId}`, { curr_abbr: user.currency })
		}))
	);
	return { tasks, nextAt: new Date(Math.max(nextMs, now.getTime())).toISOString() };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Stores up to MAX_RESULTS results the browser fetched, in one db.batch(). Rows are only ever written for the user's own
 * releases (collection or wantlist rows are not required, a row in `releases` is), and a price only while the user's
 * currency is still the `currency` the URL was signed with. A 200 whose body is not the release asked for (or is
 * empty, or another 2xx/3xx) starts a backoff like a failure, so it cannot block the queue; 0 (network) and 429 write nothing either (the caller pauses); 404/410 settle the release with "no market
 * data"; any other status starts or lengthens a backoff. A 401 is the route's business (it flags the account for reconnecting).
 *
 * Per applied price: release_prices 1 row, price_snapshots 1 row the first time of the day (INSERT OR IGNORE; only for a
 * want), releases 1 row for an enrichment.
 */
export async function applyWork(db: D1Database, user: User, results: WorkResult[], now: Date = new Date()): Promise<{ applied: number }> {
	const at = now.toISOString();
	const day = at.slice(0, 10);
	const out: D1PreparedStatement[] = [];
	const holds = 'EXISTS (SELECT 1 FROM releases WHERE user_id = ?1 AND id = ?2)';
	const currencyIs = 'EXISTS (SELECT 1 FROM users WHERE id = ?1 AND currency = ?6)';
	const putPrice = (id: number, currency: string, price: number | null, numForSale: number) => {
		out.push(
			db
				.prepare(
					`INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at)
					 SELECT ?1, ?2, ?3, ?4, ?5 WHERE ${currencyIs} AND ${holds}
					 ON CONFLICT(user_id, release_id) DO UPDATE SET lowest_price = excluded.lowest_price,
					   num_for_sale = excluded.num_for_sale, checked_at = excluded.checked_at`
				)
				.bind(user.id, id, price, numForSale, at, currency),
			db
				.prepare(
					`INSERT OR IGNORE INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale)
					 SELECT ?1, ?2, ?3, ?4, ?5 WHERE ${currencyIs} AND ${holds}
					   AND EXISTS (SELECT 1 FROM wants WHERE user_id = ?1 AND release_id = ?2)`
				)
				.bind(user.id, id, day, price, numForSale, currency),
			db.prepare('DELETE FROM fetch_backoff WHERE user_id = ? AND release_id = ?').bind(user.id, id)
		);
	};
	const putBackoff = (id: number) =>
		out.push(
			db
				.prepare(
					`INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after)
					 SELECT ?1, ?2, 1, ?3 WHERE ${holds}
					 ON CONFLICT(user_id, release_id) DO UPDATE SET
					   retry_after = strftime('%Y-%m-%dT%H:%M:%fZ', ?4, '+' || min(${MAX_BACKOFF_HOURS}, 1 << min(fail_count, 10)) || ' hours'),
					   fail_count = fail_count + 1`
				)
				.bind(user.id, id, new Date(now.getTime() + HOUR_MS).toISOString(), at)
		);
	let applied = 0;
	for (const r of results.slice(0, MAX_RESULTS)) {
		if (!r || (r.kind !== 'enrich' && r.kind !== 'price') || !Number.isInteger(r.releaseId) || r.releaseId <= 0 || !Number.isInteger(r.status)) continue;
		const currency = typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency) ? r.currency : '';
		// A real release answer always carries num_for_sale; without it the body (say, only an id) must not overwrite a stored price.
		const num = isRecord(r.body) && typeof r.body.num_for_sale === 'number' && Number.isInteger(r.body.num_for_sale) && r.body.num_for_sale >= 0 ? r.body.num_for_sale : null;
		if (r.status === 200 && isRecord(r.body) && r.body.id === r.releaseId && currency && num !== null) {
			const country = typeof r.body.country === 'string' && r.body.country ? r.body.country.slice(0, 120) : null;
			const price = typeof r.body.lowest_price === 'number' && Number.isFinite(r.body.lowest_price) && r.body.lowest_price >= 0 ? r.body.lowest_price : null;
			if (r.kind === 'enrich') {
				// A known country is kept when Discogs reports none.
				out.push(db.prepare('UPDATE releases SET country = COALESCE(?3, country), enriched_at = ?4 WHERE user_id = ?1 AND id = ?2').bind(user.id, r.releaseId, country, at));
			}
			putPrice(r.releaseId, currency, price, num);
			applied++;
		} else if ((r.status === 404 || r.status === 410) && currency) {
			out.push(db.prepare('UPDATE releases SET enriched_at = COALESCE(enriched_at, ?3) WHERE user_id = ?1 AND id = ?2').bind(user.id, r.releaseId, at));
			putPrice(r.releaseId, currency, null, 0);
			applied++;
		} else if (r.status !== 0 && r.status !== 401 && r.status !== 429) {
			// 5xx, another 4xx, a 200 that is not the release asked for, any other 2xx/3xx: the n-th consecutive failure
			// waits min(24 h, 1 h x 2^(n-1)), so one bad release never keeps coming back at the head of the queue.
			putBackoff(r.releaseId);
			applied++;
		}
	}
	if (out.length) await db.batch(out);
	return { applied };
}
