// Background work for one user (pressing countries and marketplace prices). The Worker never calls Discogs: nextWork
// picks what is due and signs one /releases/{id} URL per task; the browser fetches them; applyWork validates what comes
// back and stores it. Every query is scoped to the user. applyWork makes one db.batch(); nextWork a few (see its comment).
import { FRESH_MS } from '../freshness';
import { cleanTracksText } from '../tracks';
import type { User } from '../types';
import type { DiscogsQuery } from './discogs/sign';

export type WorkKind = 'enrich' | 'price';

export interface WorkTask {
	kind: WorkKind;
	releaseId: number;
	url: string;
	/** The `curr_abbr` the URL was signed with: it must come back with the result (see applyWork). */
	currency: string;
	/** Enrich tasks only: how many collection instances (copies) the user owns of this release; the dashboard counts instances. */
	copies?: number;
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
 * P1: releases without `enriched_at` (their pressing country). No ORDER BY: with the user's enriched index the scan walks
 * the NULL entries in id order and stops after the first matches (an ORDER BY made SQLite sort every unenriched row, so
 * a 10,000-item first sync read the whole backlog on each of its ~2,000 rounds). `?1` user, `?2` now, `?3` limit.
 */
export const P1_SQL = `SELECT r.id AS release_id,
	 (SELECT COUNT(*) FROM collection_items cc WHERE cc.user_id = ?1 AND cc.release_id = r.id) AS copies FROM releases r INDEXED BY idx_releases_user_enriched
	 WHERE r.user_id = ?1 AND r.enriched_at IS NULL AND NOT ${backedOff('r.id')}
	   AND (EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = ?1 AND c.release_id = r.id)
	     OR EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ?1 AND w.release_id = r.id))
	 LIMIT ?3`;

/**
 * PT: held releases already enriched whose track titles were never read (an older release, or one a client without track
 * support answered). Mirrors P1: the partial index lists exactly these rows (the WHERE repeats its condition literally),
 * no ORDER BY, so a round reads about `limit` rows. Joins the first batch only when the client asked for tracks.
 */
export const PT_SQL = `SELECT r.id AS release_id FROM releases r INDEXED BY idx_releases_tracks_todo
	 WHERE r.user_id = ?1 AND r.tracks_at IS NULL AND r.enriched_at IS NOT NULL AND NOT ${backedOff('r.id')}
	   AND (EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = ?1 AND c.release_id = r.id)
	     OR EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ?1 AND w.release_id = r.id))
	 LIMIT ?3`;

/**
 * P2: wants whose price is missing or older than the cutoff `?4`. Skipped (constant false, no scan) while
 * `users.work_p2_after` is in the future: nextWork sets it when no want is due, to the earliest instant one can be.
 */
const P2_SQL = `SELECT w.release_id AS release_id FROM users u
	 JOIN wants w ON w.user_id = u.id
	 LEFT JOIN release_prices rp ON rp.user_id = w.user_id AND rp.release_id = w.release_id
	 WHERE u.id = ?1 AND COALESCE(u.work_p2_after, '') <= ?2
	   AND (rp.checked_at IS NULL OR rp.checked_at < ?4) AND NOT ${backedOff('w.release_id')}
	 ORDER BY rp.checked_at IS NOT NULL, rp.checked_at, w.release_id LIMIT ?3`;

/**
 * P3: collection releases never priced, resuming after the cursor `?4` (`users.work_p3_after`, the last id handed out) in
 * the order of the user's collection-by-release index, so a round never re-reads the part already walked.
 */
const P3_SQL = `SELECT DISTINCT ci.release_id AS release_id FROM collection_items ci
	 WHERE ci.user_id = ?1 AND ci.release_id > ?4
	   AND NOT EXISTS (SELECT 1 FROM release_prices rp WHERE rp.user_id = ci.user_id AND rp.release_id = ci.release_id)
	   AND NOT ${backedOff('ci.release_id')}
	 ORDER BY ci.release_id LIMIT ?3`;

/** P4: collection prices older than the stale cutoff `?4`, oldest first. */
const P4_SQL = `SELECT DISTINCT ci.release_id AS release_id, rp.checked_at AS checked_at FROM collection_items ci
	 JOIN release_prices rp ON rp.user_id = ci.user_id AND rp.release_id = ci.release_id
	 WHERE ci.user_id = ?1 AND rp.checked_at < ?4 AND NOT ${backedOff('ci.release_id')}
	 ORDER BY rp.checked_at, ci.release_id LIMIT ?3`;

/** The longest the browser is told to sleep when nothing is due: a finished sync or a newly opened tab wakes it earlier. */
export const MAX_IDLE_MS = HOUR_MS;

export interface NextWork {
	tasks: WorkTask[];
	/** ISO instant of the earliest moment something can become due (a want's price turns 5 h old, a backoff ends), at most MAX_IDLE_MS ahead. */
	nextAt: string;
}

/**
 * Up to `limit` due tasks (none when nothing is due), each with a signed `/releases/{id}` URL in the user's currency, and
 * the instant the browser should ask again. Priorities: P1 enrich, P2 want prices, PT track titles (only when `withTracks`),
 * P3 never priced, P4 stale prices. PT joins the first batch (no extra round trip) and ignores `work_scan_after`; a result
 * that carries `tracks` settles the release, which is why an old client (`withTracks` false) is never handed PT tasks.
 * Reads are bounded so a long backlog (10,000 releases = ~2,000 rounds) never re-walks what it already handed out:
 * - P1 has no sort (see P1_SQL); P2 is skipped while `work_p2_after` says no want is due, and takes one slot even when P1
 *   alone could fill the batch, so wants stay fresh during a long first enrichment;
 * - P3 resumes after `work_p3_after` and wraps to the start once (to pick up releases whose answer never came);
 * - P3/P4 run only when P1/P2 left room AND the last full scan that found nothing is over (`work_scan_after`, at most an
 *   hour ahead). A finished sync or a currency change clears `work_scan_after`, `work_p2_after` and `work_p3_after`.
 * Up to three batches (P1+P2+PT; markers and next-due times; P3+P4), plus single writes for a cursor or marker.
 */
export async function nextWork(
	db: D1Database,
	user: User,
	signer: (path: string, query: DiscogsQuery) => Promise<string>,
	limit = MAX_RESULTS,
	now: Date = new Date(),
	withTracks = false
): Promise<NextWork> {
	const at = now.toISOString();
	const wantBefore = new Date(now.getTime() - WANT_DUE_MS).toISOString();
	const staleBefore = new Date(now.getTime() - STALE_PRICE_DAYS * DAY_MS).toISOString();
	const q = (sql: string, ...extra: unknown[]) => db.prepare(sql).bind(user.id, at, limit, ...extra);
	const picked = new Map<number, WorkKind>();
	const take = (rows: Array<{ release_id: number }>, kind: WorkKind, max = limit): number | undefined => {
		let last: number | undefined;
		for (const row of rows)
			if (picked.size < max && !picked.has(row.release_id)) {
				picked.set(row.release_id, kind);
				last = row.release_id;
			}
		return last;
	};
	let nextMs = now.getTime() + MAX_IDLE_MS;
	const [p1, p2, gate, pt] = await db.batch<{ release_id: number; v?: string | null; copies?: number }>([
		q(P1_SQL),
		q(P2_SQL, wantBefore),
		db.prepare('SELECT work_p2_after AS v FROM users WHERE id = ?').bind(user.id),
		...(withTracks ? [q(PT_SQL)] : [])
	]);
	// One slot for a want that is due and that P1 would not hand out anyway, then P1, then the rest of P2.
	const p1Ids = new Set(p1.results.map((r) => r.release_id));
	const wantSlot = p2.results.find((r) => !p1Ids.has(r.release_id));
	if (wantSlot && p1.results.length >= limit) {
		take(p1.results, 'enrich', limit - 1);
		take([wantSlot], 'price');
	}
	take(p1.results, 'enrich');
	take(p2.results, 'price');
	take(pt?.results ?? [], 'price');
	const gateAfter = gate.results[0]?.v;
	const wantGated = !!gateAfter && gateAfter > at;
	const wantIdle = !wantGated && p2.results.length === 0;
	if (picked.size < limit || wantIdle) {
		const [scan, want, back] = await db.batch<{ v: string | null; c?: number }>([
			db.prepare('SELECT work_scan_after AS v, work_p3_after AS c FROM users WHERE id = ?').bind(user.id),
			db
				.prepare(
					`SELECT MIN(rp.checked_at) AS v FROM wants w CROSS JOIN release_prices rp ON rp.user_id = w.user_id AND rp.release_id = w.release_id
					 WHERE w.user_id = ?1 AND rp.checked_at >= ?2`
				)
				.bind(user.id, wantBefore),
			db.prepare('SELECT MIN(retry_after) AS v FROM fetch_backoff WHERE user_id = ?1 AND retry_after > ?2').bind(user.id, at)
		]);
		const wantAt = want.results[0]?.v;
		const wantDueMs = wantAt ? new Date(wantAt).getTime() + WANT_DUE_MS : null;
		if (wantDueMs !== null) nextMs = Math.min(nextMs, wantDueMs);
		const backAt = back.results[0]?.v;
		if (backAt) nextMs = Math.min(nextMs, new Date(backAt).getTime());
		if (wantIdle) {
			// No want is due: do not look again before the earliest one can be (or a backoff ends), at most an hour.
			const resume = Math.min(wantDueMs ?? Infinity, backAt ? new Date(backAt).getTime() : Infinity, now.getTime() + MAX_IDLE_MS);
			await db.prepare('UPDATE users SET work_p2_after = ? WHERE id = ?').bind(new Date(resume).toISOString(), user.id).run();
		}
		const scanAfter = scan.results[0]?.v;
		if (picked.size < limit && (!scanAfter || scanAfter <= at)) {
			const cursor = scan.results[0]?.c ?? 0;
			const [p3, p4] = await db.batch<{ release_id: number }>([q(P3_SQL, cursor), q(P4_SQL, staleBefore)]);
			let p3Rows = p3.results;
			if (p3Rows.length === 0 && cursor > 0) {
				// The scan reached the end: start over once, so a release whose answer never came is offered again.
				p3Rows = (await q(P3_SQL, 0).all<{ release_id: number }>()).results;
			}
			const lastP3 = take(p3Rows, 'price');
			take(p4.results, 'price');
			if (lastP3 !== undefined) {
				await db.prepare('UPDATE users SET work_p3_after = ? WHERE id = ?').bind(lastP3, user.id).run();
			} else if (picked.size === 0) {
				// Nothing in the whole collection is due: do not scan again before the earliest backoff end (at most an hour).
				const resume = backAt ? Math.min(new Date(backAt).getTime(), now.getTime() + MAX_IDLE_MS) : now.getTime() + MAX_IDLE_MS;
				await db.prepare('UPDATE users SET work_scan_after = ?, work_p3_after = 0 WHERE id = ?').bind(new Date(resume).toISOString(), user.id).run();
			}
		}
	}
	const copies = new Map(p1.results.map((r) => [r.release_id, r.copies ?? 0]));
	const tasks = await Promise.all(
		[...picked].map(async ([releaseId, kind]) => ({
			kind,
			releaseId,
			currency: user.currency,
			...(kind === 'enrich' ? { copies: copies.get(releaseId) ?? 0 } : {}),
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
 * want), releases 1 row for an enrichment, and releases 1 row the first time tracks arrive (a price result may carry them).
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
			// Track titles: only a string settles them (a result without one leaves both columns alone, so the release comes back).
			const tracks = cleanTracksText(r.body.tracks);
			if (r.kind === 'enrich') {
				// A known country is kept when Discogs reports none.
				out.push(
					tracks === null
						? db.prepare('UPDATE releases SET country = COALESCE(?3, country), enriched_at = ?4 WHERE user_id = ?1 AND id = ?2').bind(user.id, r.releaseId, country, at)
						: db
								.prepare('UPDATE releases SET country = COALESCE(?3, country), enriched_at = ?4, tracks_text = ?5, tracks_at = ?4 WHERE user_id = ?1 AND id = ?2')
								.bind(user.id, r.releaseId, country, at, tracks)
				);
			} else if (tracks !== null) {
				// Written only when the text is new or changed, so repeating an answer writes no row.
				out.push(
					db
						.prepare('UPDATE releases SET tracks_text = ?3, tracks_at = ?4 WHERE user_id = ?1 AND id = ?2 AND (tracks_at IS NULL OR tracks_text IS NOT ?3)')
						.bind(user.id, r.releaseId, tracks, at)
				);
			}
			putPrice(r.releaseId, currency, price, num);
			applied++;
		} else if ((r.status === 404 || r.status === 410) && currency) {
			// No tracklist will ever come: settle the tracks (empty) where they were still unread.
			out.push(
				db
					.prepare("UPDATE releases SET enriched_at = COALESCE(enriched_at, ?3), tracks_text = COALESCE(tracks_text, ''), tracks_at = COALESCE(tracks_at, ?3) WHERE user_id = ?1 AND id = ?2")
					.bind(user.id, r.releaseId, at)
			);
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
