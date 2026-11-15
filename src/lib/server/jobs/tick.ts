// Scheduled job: enriches releases with their pressing country and records marketplace prices, including
// one daily price snapshot per wanted release (the input of the "deals" rule). Runs from a separate cron
// Worker, so imports are relative only (no $app/*, no $lib/*, no cloudflare:workers).
//
// Work is selected per user, never for all users at once: one query picks at most USERS_PER_TICK users (the
// least recently served first), and each picked user then gets a few bounded queries over its own rows. The
// small `job_state` table remembers who was served last and which kinds of work are known to be finished, so a
// user without pending work costs nothing but its row in the pick query.
//
// Every /releases/{id} call is made with the stored OAuth token of the user whose item it is, priced in that
// user's currency: under app-key auth Discogs ignores `curr_abbr`.
import { FRESH_MS } from '../../freshness';
import { clientFor, DiscogsError, type DiscogsClient, type DiscogsEnv } from '../discogs/client';

export interface TickEnv extends DiscogsEnv {
	DB: D1Database;
}
export interface TickResult {
	/** Releases that got `enriched_at` in this run. A release Discogs answers 404 (or another settled 4xx) for is included: it is marked and not retried. */
	enriched: number;
	/** Successful price writes. */
	priced: number;
	stoppedBy: 'budget' | 'empty' | 'rate';
}
export interface TickTransport {
	fetch?: typeof fetch;
	sleep?: (ms: number) => Promise<void>;
}

/** Cloudflare's free plan allows 50 subrequests per invocation; 40 leaves room for the client's 429 retries. */
export const DEFAULT_BUDGET = 40;
/**
 * A wanted release is due when its price is older than this (or missing): one hour under the six-hour display limit
 * (FRESH_MS), so a refresh that waits for the next slow tick, or for another user's turn, still lands in time.
 */
export const WANT_DUE_MS = FRESH_MS - 3_600_000;
/**
 * Priority 2 never stays "done" for good: when its selection comes back short and worked off, job_state.snap_day
 * holds the ISO moment of the user's next look at its wants ('' or an old 'YYYY-MM-DD' value means "look now"): the
 * earliest moment a priced want turns WANT_DUE_MS old (or, when every want is in backoff, the earliest end of a
 * backoff), but never sooner than WANT_LOOK_MS from now. Only a user without wants gets WANT_NEVER: wants only change
 * through a sync, and a finished sync resets the column to ''. The worst age of a price at refresh time is
 * WANT_DUE_MS plus WANT_LOOK_MS plus one slow-tick interval, which stays under FRESH_MS.
 */
export const WANT_LOOK_MS = 30 * 60_000;
export const WANT_NEVER = '9999-12-31T00:00:00.000Z';
/** Placeholder in UserState.snapDay: the final batch replaces it by the user's next look (lookSql). */
const LOOK_PENDING = '~look';
/**
 * Next look at the wants, per user whose snap_day is LOOK_PENDING (it runs in the final batch, after the tick's own
 * price and backoff writes). `?1` WANT_NEVER, `?2` the earliest allowed moment (now + WANT_LOOK_MS), `?3` now minus
 * WANT_DUE_MS, `?4` now, `?5` LOOK_PENDING. Without wants: WANT_NEVER (only a sync changes wants). Otherwise the
 * earlier of the moment the earliest not yet due price turns WANT_DUE_MS old and the earliest pending backoff of a
 * want in the user's currency, never before `?2`; with wants but neither (nothing known), `?2`. So a user whose wants
 * are all in backoff is looked at again when the backoff ends, not never.
 */
export const lookSql = (n: number) => `UPDATE job_state SET snap_day = CASE
		WHEN NOT EXISTS (SELECT 1 FROM wants w WHERE w.user_id = job_state.user_id) THEN ?1
		ELSE (SELECT CASE WHEN f.t >= ?1 THEN ?2 ELSE MAX(?2, f.t) END FROM (SELECT MIN(
			COALESCE((SELECT strftime('%Y-%m-%dT%H:%M:%fZ', MIN(rp.checked_at), '+${WANT_DUE_MS / 1000} seconds') FROM wants w
				JOIN release_prices rp ON rp.release_id = w.release_id AND rp.currency = u.currency
				WHERE w.user_id = job_state.user_id AND rp.checked_at >= ?3), ?1),
			COALESCE((SELECT MIN(b.retry_after) FROM wants w
				JOIN fetch_backoff b ON b.release_id = w.release_id AND b.currency = u.currency AND b.retry_after > ?4
				WHERE w.user_id = job_state.user_id), ?1)) AS t) f)
	END
	FROM users u WHERE u.id = job_state.user_id AND job_state.snap_day = ?5
		AND job_state.user_id IN (${Array.from({ length: n }, (_, i) => `?${6 + i}`).join(', ')})`;
/** A collection price older than this is refreshed (lowest priority). */
export const STALE_PRICE_DAYS = 7;
/**
 * Default of the `slowEvery` parameter of runTick: priorities 2 to 4 only run on ticks whose UTC minute of the day is
 * divisible by it. The cron Worker overrides it with TICK_SLOW_EVERY (see parseTickSize).
 */
export const SLOW_PHASE_EVERY_MINUTES = 10;
/** Default of TICK_SLOW_EVERY when missing or invalid: every tick is a slow tick. */
export const DEFAULT_SLOW_EVERY = 1;
/** Expired sessions are deleted on slow ticks; price snapshots older than this many days too. */
const PRUNE_SNAPSHOT_DAYS = 90;
/** Users served in one tick; the call budget is shared equally among them. */
export const USERS_PER_TICK = 6;
/** Sizes of a free-plan tick (10 ms CPU per invocation), the defaults of the cron Worker's TICK_BUDGET / TICK_USERS. */
export const FREE_PLAN_BUDGET = 6;
export const FREE_PLAN_USERS = 3;

/**
 * Reads the TICK_BUDGET, TICK_USERS and TICK_SLOW_EVERY vars: integers, clamped to 1..DEFAULT_BUDGET, 1..USERS_PER_TICK
 * and 1..60, defaults when missing or invalid (6, 3 and 1).
 */
export function parseTickSize(vars: { TICK_BUDGET?: unknown; TICK_USERS?: unknown; TICK_SLOW_EVERY?: unknown }): {
	budget: number;
	users: number;
	slowEvery: number;
} {
	const one = (raw: unknown, fallback: number, max: number) => {
		const text = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : '';
		if (!/^[+-]?[0-9]+$/.test(text)) return fallback;
		return Math.min(max, Math.max(1, Number(text)));
	};
	return { budget: one(vars.TICK_BUDGET, FREE_PLAN_BUDGET, DEFAULT_BUDGET), users: one(vars.TICK_USERS, FREE_PLAN_USERS, USERS_PER_TICK),
		slowEvery: one(vars.TICK_SLOW_EVERY, DEFAULT_SLOW_EVERY, 60)
	};
}
/** A user whose token got a 401 (or could not be decrypted) is left alone this long. */
const AUTH_RETRY_HOURS = 24;
/** Backoff rows this long past their retry_after are deleted. */
const PRUNE_BACKOFF_DAYS = 30;
/** Stop the tick when Discogs says fewer calls than this are left in the current minute. */
const RATE_FLOOR = 5;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MAX_BACKOFF_HOURS = 24;
const LOG = '[disclens:tick]';

// D1 allows at most 100 bound parameters per statement: rows per multi-row statement.
const ENRICH_PER_STATEMENT = 30; // 3 params per row + 1
const MARK_PER_STATEMENT = 90;
const PRICES_PER_STATEMENT = 18; // 5 params per row
const BACKOFF_PER_STATEMENT = 30; // 3 params per row + 1
const CLEAR_PER_STATEMENT = 45; // 2 params per row
const STATE_PER_STATEMENT = 10; // 9 params per row + 1
const RETRY_PAIRS_PER_STATEMENT = 33; // 3 params per row

/** 1 enrichment, 2 wanted prices older than 5 h (and the day's snapshot), 3 collection releases never priced, 4 stale collection prices. */
type Phase = 1 | 2 | 3 | 4;
interface Candidate {
	release_id: number;
	wanted?: number;
	/** Failures already stored for the pair (0 when none): gives the next backoff delay. */
	fc: number;
}
/** A picked user with its stored job state (defaults when it has no row yet). */
interface PickedUser {
	id: number;
	currency: string;
	token_enc: string;
	enrich_done: number;
	/** ISO moment before which priority 2 needs no new look ('' or an old day string = look now). */
	snap_day: string;
	unpriced_done: number;
	stale_day: string;
	retry_at: string | null;
	served_at: string;
}
/** What the tick decided for one served user: the row written back to job_state. */
interface UserState {
	id: number;
	/** The token the tick picked the user with: a 401 is recorded only while the stored token is still this one. */
	tokenEnc: string;
	enrichDone: boolean;
	snapDay: string;
	unpricedDone: boolean;
	staleDay: string;
	/** Earliest retry_after of the pairs that failed with a backoff while serving this user; null = none pending. */
	retryAt: string | null;
	authFailed: boolean;
}
interface PriceRow {
	releaseId: number;
	currency: string;
	lowestPrice: number | null;
	numForSale: number;
}

const placeholders = (n: number, one: string, sep = ', ') => Array(n).fill(one).join(sep);
function chunks<T>(rows: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
	return out;
}

/** True for a pair whose fetch failed recently and is not due again yet (`?2` is the currency, `?3` now). */
const backedOff = (release: string) =>
	`EXISTS (SELECT 1 FROM fetch_backoff b WHERE b.release_id = ${release} AND b.currency = ?2 AND b.retry_after > ?3)`;

/** The failure count stored for the pair (release, the user's currency): 0 when it has no backoff row. */
const failCount = (release: string) =>
	`COALESCE((SELECT b2.fail_count FROM fetch_backoff b2 WHERE b2.release_id = ${release} AND b2.currency = ?2), 0) AS fc`;

/**
 * Step 1: the users to serve in this tick, with their stored state. One statement with five bound parameters
 * (the 24-hour cutoff for auth failures, the slow flag, today, the limit, now), however many users exist. A user
 * is a candidate when it has a token, did not fail authorization lately, and may have work: enrichment not known
 * to be finished; on slow ticks, the want pass due again (its look-again moment is over), or the never-priced /
 * stale passes not finished; or a backoff retry that
 * is due (`retry_at <= now`; off the slow ticks only once, while `served_at` is still before `retry_at`, so a due
 * retry waiting for the next slow tick is not picked every minute).
 */
function pickUsers(db: D1Database, at: { authCutoff: string; slow: boolean; day: string; now: string; limit: number }) {
	return db
		.prepare(
			`SELECT u.id, u.currency, u.token_enc, COALESCE(j.enrich_done, 0) AS enrich_done, COALESCE(j.snap_day, '') AS snap_day,
				COALESCE(j.unpriced_done, 0) AS unpriced_done, COALESCE(j.stale_day, '') AS stale_day,
				j.retry_at AS retry_at, COALESCE(j.served_at, '') AS served_at
			 FROM users u LEFT JOIN job_state j ON j.user_id = u.id
			 WHERE u.token_enc IS NOT NULL AND (j.auth_failed_at IS NULL OR j.auth_failed_at < ?1)
			   AND (COALESCE(j.enrich_done, 0) = 0 OR (?2 = 1 AND (COALESCE(j.snap_day, '') <= ?5
			        OR COALESCE(j.unpriced_done, 0) = 0 OR COALESCE(j.stale_day, '') <> ?3))
			        OR (j.retry_at IS NOT NULL AND j.retry_at <= ?5 AND (?2 = 1 OR COALESCE(j.served_at, '') < j.retry_at)))
			 ORDER BY COALESCE(j.served_at, ''), u.id LIMIT ?4`
		)
		.bind(at.authCutoff, at.slow ? 1 : 0, at.day, at.limit, at.now)
		.all<PickedUser>();
}

/**
 * Step 3: the next candidates of one priority for one user. Every query is scoped to the user (bound: user id,
 * currency, now, limit, plus a day or a cutoff) and starts from that user's own rows (the primary keys of
 * collection_items and wants), so its cost follows that user's holdings and never the other users'. Pairs in
 * backoff are left out. Priority 2 takes the wants whose price is missing or older than WANT_DUE_MS, never-priced first
 * and then the oldest `release_prices.checked_at`, so a wantlist bigger than the budget is covered in rotation.
 * `?1` user, `?2` currency, `?3` now, `?4` limit, `?5` due cutoff (priority 2) or stale cutoff (4).
 */
function selectForUser(
	db: D1Database,
	phase: Phase,
	user: PickedUser,
	at: { now: string; day: string; staleBefore: string; wantDueBefore: string },
	limit: number
) {
	const who = [user.id, user.currency, at.now, limit] as const;
	if (phase === 1) {
		// "wanted": the user wants the release, so today's snapshot is written together with the enrichment.
		return db
			.prepare(
				`SELECT h.release_id AS release_id, ${failCount('h.release_id')}, EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ?1 AND w.release_id = h.release_id) AS wanted
				 FROM (SELECT release_id FROM collection_items WHERE user_id = ?1 UNION SELECT release_id FROM wants WHERE user_id = ?1) h
				 JOIN releases r ON r.id = h.release_id
				 WHERE r.enriched_at IS NULL AND NOT ${backedOff('h.release_id')}
				 ORDER BY h.release_id LIMIT ?4`
			)
			.bind(...who);
	}
	if (phase === 2) {
		return db
			.prepare(
				`SELECT w.release_id AS release_id, ${failCount('w.release_id')} FROM wants w
				 LEFT JOIN release_prices rp ON rp.release_id = w.release_id AND rp.currency = ?2
				 WHERE w.user_id = ?1
				   AND (rp.checked_at IS NULL OR rp.checked_at < ?5)
				   AND NOT ${backedOff('w.release_id')}
				 ORDER BY rp.checked_at IS NOT NULL, rp.checked_at, w.release_id LIMIT ?4`
			)
			.bind(...who, at.wantDueBefore);
	}
	if (phase === 3) {
		return db
			.prepare(
				`SELECT DISTINCT ci.release_id AS release_id, ${failCount('ci.release_id')} FROM collection_items ci
				 WHERE ci.user_id = ?1
				   AND NOT EXISTS (SELECT 1 FROM release_prices rp WHERE rp.release_id = ci.release_id AND rp.currency = ?2)
				   AND NOT ${backedOff('ci.release_id')}
				 ORDER BY ci.release_id LIMIT ?4`
			)
			.bind(...who);
	}
	return db
		.prepare(
			`SELECT DISTINCT ci.release_id AS release_id, ${failCount('ci.release_id')}, rp.checked_at AS checked_at FROM collection_items ci
			 JOIN release_prices rp ON rp.release_id = ci.release_id AND rp.currency = ?2
			 WHERE ci.user_id = ?1 AND rp.checked_at < ?5 AND NOT ${backedOff('ci.release_id')}
			 ORDER BY rp.checked_at, ci.release_id LIMIT ?4`
		)
		.bind(...who, at.staleBefore);
}

/**
 * For a user whose due retry was just re-evaluated: the earliest retry_after, still in the future, of pairs in
 * backoff among its holdings (a pair that was not due yet when another one was retried). Only run for due users.
 */
async function pendingBackoff(db: D1Database, user: PickedUser, now: string): Promise<string | null> {
	const row = await db
		.prepare(
			`SELECT MIN(b.retry_after) AS t FROM (SELECT release_id FROM collection_items WHERE user_id = ?1 UNION SELECT release_id FROM wants WHERE user_id = ?1) h
			 JOIN fetch_backoff b ON b.release_id = h.release_id AND b.currency = ?2 AND b.retry_after > ?3`
		)
		.bind(user.id, user.currency, now)
		.first<{ t: string | null }>();
	return row?.t ?? null;
}

/** Everything a tick learned, written in a few multi-row statements at the end. */
class Writes {
	/** One entry per release (the first fetch wins), even when several currencies fetched it. */
	enrich = new Map<number, string | null>();
	marked = new Set<number>();
	prices = new Map<string, PriceRow>();
	snapshots = new Map<string, PriceRow>();
	/** Pairs whose fetch failed in a way worth retrying later (5xx, network, malformed body). */
	failed = new Map<string, { releaseId: number; currency: string; retryAfter: string }>();
	/** Pairs that are settled (priced, or answered with a 4xx): their backoff row, if any, goes away. */
	cleared = new Map<string, { releaseId: number; currency: string }>();
	/** The served users' job_state rows. */
	states: UserState[] = [];

	addPrice(p: PriceRow, snapshot: boolean) {
		const key = `${p.releaseId}:${p.currency}`;
		this.prices.set(key, p);
		this.cleared.set(key, p);
		if (snapshot) this.snapshots.set(key, p);
	}

	addFailure(releaseId: number, currency: string, retryAfter: string) {
		this.failed.set(`${releaseId}:${currency}`, { releaseId, currency, retryAfter });
	}

	statements(db: D1Database, now: Date, day: string, prune: boolean, minLook: string): D1PreparedStatement[] {
		const checkedAt = now.toISOString();
		const out: D1PreparedStatement[] = [];
		// country and enriched_at only: no other release column (search_text included) is touched, and a
		// known country is kept when Discogs reports none.
		for (const rows of chunks([...this.enrich].map(([id, country]) => ({ id, country })), ENRICH_PER_STATEMENT)) {
			out.push(
				db
					.prepare(
						`UPDATE releases SET country = COALESCE(CASE id ${placeholders(rows.length, 'WHEN ? THEN ?', ' ')} END, country), enriched_at = ?
						 WHERE id IN (${placeholders(rows.length, '?')})`
					)
					.bind(...rows.flatMap((r) => [r.id, r.country]), checkedAt, ...rows.map((r) => r.id))
			);
		}
		for (const ids of chunks([...this.marked], MARK_PER_STATEMENT)) {
			out.push(
				db
					.prepare(`UPDATE releases SET enriched_at = ? WHERE enriched_at IS NULL AND id IN (${placeholders(ids.length, '?')})`)
					.bind(checkedAt, ...ids)
			);
		}
		for (const rows of chunks([...this.prices.values()], PRICES_PER_STATEMENT)) {
			out.push(
				db
					.prepare(
						`INSERT INTO release_prices (release_id, currency, lowest_price, num_for_sale, checked_at)
						 VALUES ${placeholders(rows.length, '(?, ?, ?, ?, ?)')}
						 ON CONFLICT(release_id, currency) DO UPDATE SET lowest_price = excluded.lowest_price,
						   num_for_sale = excluded.num_for_sale, checked_at = excluded.checked_at`
					)
					.bind(...rows.flatMap((r) => [r.releaseId, r.currency, r.lowestPrice, r.numForSale, checkedAt]))
			);
		}
		for (const rows of chunks([...this.snapshots.values()], PRICES_PER_STATEMENT)) {
			out.push(
				db
					.prepare(
						`INSERT INTO price_snapshots (release_id, currency, day, lowest_price, num_for_sale)
						 VALUES ${placeholders(rows.length, '(?, ?, ?, ?, ?)')}
						 ON CONFLICT(release_id, currency, day) DO UPDATE SET lowest_price = excluded.lowest_price,
						   num_for_sale = excluded.num_for_sale`
					)
					.bind(...rows.flatMap((r) => [r.releaseId, r.currency, day, r.lowestPrice, r.numForSale]))
			);
		}
		// Backoff: the n-th consecutive failure waits min(24 h, 1 h x 2^(n-1)). A first failure waits 1 h; on a
		// conflict the stored count (n-1) gives the delay in SQL, capped before shifting so it cannot overflow.
		const firstRetry = new Date(now.getTime() + HOUR_MS).toISOString();
		for (const rows of chunks([...this.failed.values()], BACKOFF_PER_STATEMENT)) {
			out.push(
				db
					.prepare(
						`INSERT INTO fetch_backoff (release_id, currency, fail_count, retry_after)
						 VALUES ${placeholders(rows.length, '(?, ?, 1, ?)')}
						 ON CONFLICT(release_id, currency) DO UPDATE SET
						   retry_after = strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+' || min(${MAX_BACKOFF_HOURS}, 1 << min(fail_count, 10)) || ' hours'),
						   fail_count = fail_count + 1`
					)
					.bind(...rows.flatMap((r) => [r.releaseId, r.currency, firstRetry]), checkedAt)
			);
		}
		for (const rows of chunks([...this.cleared.values()], CLEAR_PER_STATEMENT)) {
			out.push(
				db
					.prepare(`DELETE FROM fetch_backoff WHERE (release_id, currency) IN (VALUES ${placeholders(rows.length, '(?, ?)')})`)
					.bind(...rows.flatMap((r) => [r.releaseId, r.currency]))
			);
		}
		// One multi-row upsert of the served users' state. A row is written only while users.token_enc is still the
		// token the tick picked: a user deleted or logged in again during the tick gets nothing (no foreign-key failure
		// that would roll the whole batch back, no stale flags over a fresh login). auth_failed_at is null for a user
		// that was served without a failure, which clears an old failure. A row whose stored reset_at is at or after this
		// tick's start (a tie counts) was reset by a sync while the tick ran: it keeps the flags the sync left (decided
		// inside the statement, not by a read) and only takes served_at; its retry_at is the earlier of the stored and
		// the new one. Per row, columns: 1 id, 2 token, 3 auth_failed_at, 4 served_at, 5 to 8 flags, 9 retry_at.
		for (const rows of chunks(this.states, STATE_PER_STATEMENT)) {
			const start = `?${rows.length * 9 + 1}`;
			const keep = (col: string) => `${col} = CASE WHEN job_state.reset_at >= ${start} THEN job_state.${col} ELSE excluded.${col} END`;
			out.push(
				db
					.prepare(
						`INSERT INTO job_state (user_id, served_at, enrich_done, snap_day, unpriced_done, stale_day, retry_at, auth_failed_at)
						 SELECT column1, column4, column5, column6, column7, column8, column9, column3
						 FROM (VALUES ${placeholders(rows.length, '(?, ?, ?, ?, ?, ?, ?, ?, ?)')})
						 WHERE (SELECT token_enc FROM users WHERE id = column1) = column2
						 ON CONFLICT(user_id) DO UPDATE SET served_at = excluded.served_at, ${keep('enrich_done')}, ${keep('snap_day')},
						   ${keep('unpriced_done')}, ${keep('stale_day')},
						   retry_at = CASE WHEN job_state.reset_at >= ${start}
						     THEN MIN(COALESCE(job_state.retry_at, excluded.retry_at), COALESCE(excluded.retry_at, job_state.retry_at))
						     ELSE excluded.retry_at END,
						   auth_failed_at = excluded.auth_failed_at`
					)
					.bind(
						...rows.flatMap((r) => [
							r.id,
							r.tokenEnc,
							r.authFailed ? checkedAt : null,
							checkedAt,
							r.enrichDone ? 1 : 0,
							r.snapDay,
							r.unpricedDone ? 1 : 0,
							r.staleDay,
							r.retryAt
						]),
						checkedAt
					)
			);
		}
		// Other holders of a pair that failed in this tick: a user whose flags are done with no retry_at would never
		// look at that pair again. Each such user's retry_at becomes the earlier of its own and the pair's retry_after
		// (only rows that exist: a user without a job_state row is picked anyway). Driven from the holders of the
		// failed releases through idx_collection_items_release / idx_wants_release.
		for (const rows of chunks([...this.failed.values()], RETRY_PAIRS_PER_STATEMENT)) {
			out.push(
				db
					.prepare(
						`WITH f(release_id, currency, t) AS (VALUES ${placeholders(rows.length, '(?, ?, ?)')})
						 UPDATE job_state SET retry_at = CASE WHEN job_state.retry_at IS NULL OR job_state.retry_at > m.t THEN m.t ELSE job_state.retry_at END
						 FROM (SELECT u.id AS uid, MIN(h.t) AS t FROM (
						         SELECT ci.user_id AS uid, f.t AS t, f.currency AS cur FROM f JOIN collection_items ci ON ci.release_id = f.release_id
						         UNION ALL
						         SELECT w.user_id, f.t, f.currency FROM f JOIN wants w ON w.release_id = f.release_id) h
						       JOIN users u ON u.id = h.uid AND u.currency = h.cur GROUP BY u.id) m
						 WHERE job_state.user_id = m.uid`
					)
					.bind(...rows.flatMap((r) => [r.releaseId, r.currency, r.retryAfter]))
			);
		}
		// The next look at the wants of every user whose priority 2 just finished, computed here, after this tick's
		// price and backoff writes, so it needs no query of its own (see lookSql).
		// Restricted to this execution's pending users (at most USERS_PER_TICK ids), so it stays on the primary key.
		const pending = this.states.filter((r) => r.snapDay === LOOK_PENDING).map((r) => r.id);
		if (pending.length > 0) {
			out.push(
				db
					.prepare(lookSql(pending.length))
					.bind(WANT_NEVER, minLook, new Date(now.getTime() - WANT_DUE_MS).toISOString(), checkedAt, LOOK_PENDING, ...pending)
			);
		}
		if (prune) out.push(...pruneStatements(db, now));
		return out;
	}
}

/** The deletions of a slow tick (all index-driven, see migration 0009): old backoff rows, expired sessions, snapshots older than 90 days. */
function pruneStatements(db: D1Database, now: Date): D1PreparedStatement[] {
	const backoffBefore = new Date(now.getTime() - PRUNE_BACKOFF_DAYS * DAY_MS).toISOString();
	const snapshotsBefore = new Date(now.getTime() - PRUNE_SNAPSHOT_DAYS * DAY_MS).toISOString().slice(0, 10);
	return [
		db.prepare('DELETE FROM fetch_backoff WHERE retry_after < ?').bind(backoffBefore),
		db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now.toISOString()),
		db.prepare('DELETE FROM price_snapshots WHERE day < ?').bind(snapshotsBefore)
	];
}

/**
 * One scheduled run: at most `budget` Discogs calls.
 *
 * 1. One query picks up to USERS_PER_TICK users with possibly pending work, least recently served first.
 * 2. The budget is shared equally among them (the remainder to the first ones); a share a user does not use
 *    goes back to a pool that the users after it may spend.
 * 3. Each user is served in priority order (1 enrichment; on slow ticks, 2 wanted prices older than 5 h, 3 collection
 *    releases never priced, 4 stale collection prices) with one bounded query per priority over its own rows.
 *    A selection that comes back short (fewer rows than the limit it was asked for) and was fully worked off
 *    marks that kind of work as done in job_state, so the user's holdings are not scanned again until the
 *    flag is reset: by a finished sync, a login, or a due retry (below).
 *    A selection only counts as complete when every row it returned was attempted and the tick was not cut off
 *    (rate) during or before it. A pair another user already fetched in this tick is not fetched again: its
 *    outcome (price, settled, or failure) is reused for this user.
 * 4. Budget left after the first pass goes to the users whose selection was cut off by their share (a second
 *    pass from the priority where they were cut off).
 * 5. Everything is written in batched multi-row statements at the end, job_state included.
 *
 * Retry of backed-off pairs: a pair that failed is left out of every selection until its retry_after, so the
 * selection that ran meanwhile could not see it and the user's flags may be done. The tick therefore stores in
 * `job_state.retry_at` the earliest retry_after of the pairs that failed while serving the user; the pick query
 * brings the user back when it is due, with all its flags treated as not done for that tick, and the flags are
 * rewritten from what the tick finds. Every user whose flags go done in a tick also gets one statement for the
 * earliest pending backoff among its holdings in its currency (pairs another user put in backoff, or that were
 * there before a login or migration, are skipped by the selections), and retry_at is the earliest of that and
 * this tick's own failures. Users without a due retry_at are never rescanned by this mechanism, and
 * there is no periodic reset. A finished sync sets `reset_at` (a fresh clock reading when its `done` batch is built);
 * the end-of-tick upsert never writes "done" flags over a reset stamped at or after the tick's start.
 *
 * Never throws; failures are counted and logged as codes only.
 */
export async function runTick(
	env: TickEnv,
	now: Date,
	budget: number = DEFAULT_BUDGET,
	transport: TickTransport = {},
	usersPerTick: number = USERS_PER_TICK,
	slowEvery: number = SLOW_PHASE_EVERY_MINUTES
): Promise<TickResult> {
	const limit = Math.min(USERS_PER_TICK, Math.max(1, Math.floor(usersPerTick) || USERS_PER_TICK));
	const db = env.DB;
	const checkedAt = now.toISOString();
	const day = checkedAt.slice(0, 10);
	const every = Math.min(60, Math.max(1, Math.floor(slowEvery) || SLOW_PHASE_EVERY_MINUTES));
	const slow = (now.getUTCHours() * 60 + now.getUTCMinutes()) % every === 0;
	const at = {
		now: checkedAt,
		day,
		staleBefore: new Date(now.getTime() - STALE_PRICE_DAYS * DAY_MS).toISOString(),
		wantDueBefore: new Date(now.getTime() - WANT_DUE_MS).toISOString()
	};
	const minLook = new Date(now.getTime() + WANT_LOOK_MS).toISOString();
	const writes = new Writes();
	const failures = new Map<string, number>();
	const fail = (code: string) => failures.set(code, (failures.get(code) ?? 0) + 1);
	/** Users whose token failed (401 or decrypt) in this tick. */
	const authFailed = new Set<number>();
	/** (release, currency) pairs already fetched in this tick: never fetched twice. */
	const attempted = new Set<string>();
	let remaining = Math.max(0, Math.floor(budget));
	let priced = 0;
	let enriched = 0;
	let stop: 'rate' | undefined;

	// Step 1.
	let picked: PickedUser[] = [];
	try {
		const authCutoff = new Date(now.getTime() - AUTH_RETRY_HOURS * HOUR_MS).toISOString();
		picked = (await pickUsers(db, { authCutoff, slow, day, now: checkedAt, limit })).results;
	} catch {
		console.error(`${LOG} d1_error=users`); // fixed text: a D1 error message may carry SQL or values
		return { enriched: 0, priced: 0, stoppedBy: 'empty' };
	}
	if (picked.length === 0) {
		if (slow) {
			try {
				await db.batch(pruneStatements(db, now));
			} catch {
				console.error(`${LOG} write_failed`);
			}
		}
		return { enriched: 0, priced: 0, stoppedBy: 'empty' };
	}

	/** What a fetch of one (release, currency) pair came to in this tick; other users of the same currency reuse it. */
	type Outcome =
		| { kind: 'ok'; price: PriceRow; country: string | null }
		| { kind: 'gone'; price: PriceRow }
		| { kind: 'fail'; retryAfter: string };
	const outcomes = new Map<string, Outcome>();
	/** Releases that got their enrichment written (or marked) in this tick, so a reuse does not count them twice. */
	const enrichedIds = new Set<number>();
	const earliest = (...xs: (string | null)[]) => xs.filter((x): x is string => x !== null).sort()[0] ?? null;

	/** Serving of one user, in one or two passes (a second pass spends budget that was left over). */
	function makeServer(user: PickedUser) {
		// A due retry: every flag counts as not done, so this tick looks again at what it can now fetch. Off the
		// slow ticks only priority 1 runs; the other flags stay not done and retry_at stays due until a slow tick.
		const due = user.retry_at !== null && user.retry_at <= checkedAt && (slow || user.served_at < user.retry_at);
		const state: UserState = {
			id: user.id,
			tokenEnc: user.token_enc,
			enrichDone: !due && !!user.enrich_done,
			snapDay: due ? '' : user.snap_day,
			unpricedDone: !due && !!user.unpriced_done,
			staleDay: due ? '' : user.stale_day,
			retryAt: user.retry_at,
			authFailed: false
		};
		const was = { enrich: state.enrichDone, unpriced: state.unpricedDone, stale: state.staleDay };
		let newRetry: string | null = null;
		writes.states.push(state);
		let left = 0;
		/** First priority that a pass could not finish for lack of allowance; null = none. */
		let cutFrom: Phase | null = null;
		let client: DiscogsClient | undefined;

		const noteRetry = (retryAfter: string) => {
			if (newRetry === null || retryAfter < newRetry) newRetry = retryAfter;
		};

		/** A backoff failure for the pair: written at the end, and the user's retry_at remembers when it is due (same delay as the SQL upsert). */
		function backOff(c: Candidate) {
			const hours = Math.min(MAX_BACKOFF_HOURS, 2 ** Math.min(c.fc, 10));
			const retryAfter = new Date(now.getTime() + hours * HOUR_MS).toISOString();
			writes.addFailure(c.release_id, user.currency, retryAfter);
			outcomes.set(`${c.release_id}:${user.currency}`, { kind: 'fail', retryAfter });
			noteRetry(retryAfter);
		}

		/** The pair was already fetched in this tick: use that outcome instead of fetching again. */
		function reuse(c: Candidate, phase: Phase, o: Outcome) {
			if (o.kind === 'fail') {
				noteRetry(o.retryAfter); // a failure for this user too
				return;
			}
			if (phase === 1 && !enrichedIds.has(c.release_id)) {
				enrichedIds.add(c.release_id);
				if (o.kind === 'ok') writes.enrich.set(c.release_id, o.country);
				else writes.marked.add(c.release_id);
				enriched++;
			}
			if (phase === 2 || (phase === 1 && !!c.wanted)) writes.snapshots.set(`${c.release_id}:${user.currency}`, o.price);
		}

		/** Runs one priority; true when its selection came back short and every row of it was worked off. */
		async function runPhase(phase: Phase): Promise<boolean> {
			if (stop || state.authFailed) return false;
			if (left <= 0) {
				cutFrom ??= phase;
				return false;
			}
			// Pairs already fetched in this tick are skipped, so they are asked for on top of the limit; a
			// selection is short only against the limit it was really asked for.
			let skippable = 0;
			for (const key of attempted) if (key.endsWith(`:${user.currency}`)) skippable++;
			const asked = left + skippable;
			let rows: Candidate[];
			try {
				rows = (await selectForUser(db, phase, user, at, asked).all<Candidate>()).results;
			} catch {
				console.error(`${LOG} d1_error=p${phase}`); // a selection that failed decides nothing
				return false;
			}
			let complete = true;
			for (const c of rows) {
				const key = `${c.release_id}:${user.currency}`;
				if (attempted.has(key)) {
					const prior = outcomes.get(key);
					if (prior) reuse(c, phase, prior);
					else complete = false; // attempted but cut off by the rate stop: not worked off
					continue;
				}
				if (left <= 0 || stop || state.authFailed) {
					complete = false;
					cutFrom ??= left <= 0 ? phase : null;
					break;
				}
				if (!client) {
					try {
						client = await clientFor(env, { tokenEnc: user.token_enc }, { fetch: transport.fetch, sleep: transport.sleep });
					} catch {
						fail('decrypt'); // treated like a 401 for this user
						state.authFailed = true;
						complete = false;
						break;
					}
				}
				attempted.add(key);
				left--;
				remaining--;
				const empty: PriceRow = { releaseId: c.release_id, currency: user.currency, lowestPrice: null, numForSale: 0 };
				try {
					const { data, rate } = await client.get<Record<string, unknown>>(`/releases/${c.release_id}`, { curr_abbr: user.currency });
					if (typeof data !== 'object' || data === null || data.id !== c.release_id) {
						// Not the release we asked for: write nothing and retry later.
						fail('invalid');
						backOff(c);
					} else {
						// A valid body without price fields means "none for sale".
						const country = typeof data.country === 'string' && data.country ? data.country : null;
						const row: PriceRow = {
							...empty,
							lowestPrice: typeof data.lowest_price === 'number' ? data.lowest_price : null,
							numForSale: typeof data.num_for_sale === 'number' ? data.num_for_sale : 0
						};
						priced++;
						if (phase === 1) {
							if (!enrichedIds.has(c.release_id)) {
								writes.enrich.set(c.release_id, country); // another currency may have enriched it already
								enrichedIds.add(c.release_id);
								enriched++;
							}
						}
						// A wanted release also gets today's snapshot, so the same pair is not fetched again today.
						writes.addPrice(row, phase === 2 || (phase === 1 && !!c.wanted));
						outcomes.set(key, { kind: 'ok', price: row, country });
					}
					const known = rate.limit !== 0 || rate.used !== 0 || rate.remaining !== 0;
					if (known && rate.remaining < RATE_FLOOR) stop = 'rate';
				} catch (err) {
					const status = err instanceof DiscogsError ? err.status : 0;
					if (status === 429) {
						fail('429');
						stop = 'rate';
					} else if (status === 401) {
						fail('401');
						state.authFailed = true;
						attempted.delete(key); // another user of this currency may still price it
						complete = false;
						break;
					} else if (status === 404 || status === 410) {
						// Gone from Discogs. Mark the release and record "no market data" for the pair (and today's
						// snapshot when it is wanted), or it would be fetched again every tick.
						fail(String(status));
						writes.marked.add(c.release_id);
						if (phase === 1 && !enrichedIds.has(c.release_id)) {
							enrichedIds.add(c.release_id);
							enriched++;
						}
						writes.addPrice(empty, phase === 2 || (phase === 1 && !!c.wanted));
						outcomes.set(key, { kind: 'gone', price: empty });
					} else {
						// 5xx, network error or any other 4xx (403, 400...): back this pair off, write nothing.
						fail(status ? String(status) : 'net');
						backOff(c);
					}
				}
			}
			// Short and fully worked off, and the tick was not cut off (rate) during or before it.
			const short = rows.length < asked;
			if (!short && left <= 0 && complete && !stop) cutFrom ??= phase;
			return complete && short && !stop && !state.authFailed;
		}

		return {
			get cutFrom() {
				return cutFrom;
			},
			/** Spends up to `allowance` calls from priority `from` on; returns how many it used. */
			async run(allowance: number, from: Phase): Promise<number> {
				left = allowance;
				cutFrom = null;
				if (from <= 1 && !state.enrichDone && (await runPhase(1))) state.enrichDone = true;
				if (slow) {
					if (from <= 2 && state.snapDay <= checkedAt && (await runPhase(2))) state.snapDay = LOOK_PENDING; // resolved inside the final batch (see Writes.statements)
					if (from <= 3 && !state.unpricedDone && (await runPhase(3))) state.unpricedDone = true;
					if (from <= 4 && state.staleDay !== day && (await runPhase(4))) state.staleDay = day;
				}
				return allowance - left;
			},
			/**
			 * Decides retry_at (see the header comment). A due retry on a slow tick has re-evaluated everything,
			 * and a user whose flags just went done may have pairs in backoff that the selections skipped (put
			 * there by another user, or before a login or a migration): both recompute it from the earliest
			 * pending backoff among the user's holdings, one bounded statement.
			 */
			async finish() {
				const becameDone =
					(!was.enrich && state.enrichDone) ||
					(!was.unpriced && state.unpricedDone) ||
					(was.stale !== day && state.staleDay === day);
				const waiting = user.retry_at !== null && user.retry_at <= checkedAt; // due, or waiting for a slow tick
				if (!state.authFailed && ((due && slow) || (becameDone && !waiting))) {
					let pending: string | null;
					try {
						pending = await pendingBackoff(db, user, checkedAt);
					} catch {
						console.error(`${LOG} d1_error=retry`);
						pending = due ? null : user.retry_at;
					}
					state.retryAt = earliest(newRetry, pending);
				} else if (due) {
					state.retryAt = newRetry ?? user.retry_at; // off a slow tick: stays due until the slow tick re-evaluates
				} else if (waiting) {
					state.retryAt = user.retry_at; // already handled on a non-slow tick, waiting for a slow one
				} else {
					state.retryAt = earliest(user.retry_at, newRetry);
				}
				if (state.authFailed) authFailed.add(user.id);
			}
		};
	}

	// Step 2: equal shares, the remainder to the first users, unused shares carried forward.
	const shares = picked.map((_, i) => Math.floor(remaining / picked.length) + (i < remaining % picked.length ? 1 : 0));
	const servers: ReturnType<typeof makeServer>[] = [];
	let pool = 0;
	for (let i = 0; i < picked.length; i++) {
		if (stop) break;
		const allowance = Math.min(shares[i] + pool, remaining);
		if (allowance <= 0) continue; // not reached by the budget: not marked as served, it goes first next time
		const server = makeServer(picked[i]);
		servers.push(server);
		pool = allowance - (await server.run(allowance, 1));
	}
	// Second pass: budget that is left goes to the users whose selection was cut off by their share, from the
	// priority where they were cut off (earlier priorities are already decided).
	const cut = servers.filter((s) => s.cutFrom !== null);
	if (!stop && remaining > 0 && cut.length > 0) {
		const spare = remaining;
		pool = 0;
		for (let j = 0; j < cut.length; j++) {
			if (stop || remaining <= 0) break;
			const allowance = Math.min(Math.floor(spare / cut.length) + (j < spare % cut.length ? 1 : 0) + pool, remaining);
			if (allowance <= 0) continue;
			pool = allowance - (await cut[j].run(allowance, cut[j].cutFrom!));
		}
	}
	for (const server of servers) await server.finish();

	try {
		const statements = writes.statements(db, now, day, slow, minLook);
		if (statements.length) await db.batch(statements);
	} catch {
		console.error(`${LOG} write_failed`);
		enriched = 0;
		priced = 0;
	}
	if (failures.size || authFailed.size) {
		const codes = [...failures].map(([code, n]) => `${code}:${n}`).join(',');
		console.warn(`${LOG} failed=${[...failures.values()].reduce((a, b) => a + b, 0)} codes=${codes || 'none'} dead_users=${authFailed.size}`);
	}
	return { enriched, priced, stoppedBy: stop ?? (remaining <= 0 ? 'budget' : 'empty') };
}
