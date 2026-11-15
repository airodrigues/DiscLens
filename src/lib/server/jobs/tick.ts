// Scheduled job: enriches releases with their pressing country and records marketplace prices, including
// one daily price snapshot per wanted release (the input of the "deals" rule). Runs from a separate cron
// Worker, so imports are relative only (no $app/*, no $lib/*, no cloudflare:workers).
//
// Every /releases/{id} call is made with the stored OAuth token of a user who has the release, priced in that
// user's currency: under app-key auth Discogs ignores `curr_abbr`.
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

/** Cloudflare's free plan allows about 50 outbound requests per invocation. */
export const DEFAULT_BUDGET = 40;
/** A collection price older than this is refreshed (lowest priority). */
export const STALE_PRICE_DAYS = 7;
/** Priorities 2 to 4 only run on ticks whose UTC minute is divisible by this: it keeps an idle tick cheap. */
export const SLOW_PHASE_EVERY_MINUTES = 10;
/** How many of the oldest stale-price candidates priority 4 numbers for the round-robin in one selection. */
const STALE_WINDOW = 400;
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

/** 1 enrichment, 2 daily want snapshots, 3 collection releases never priced, 4 stale collection prices. */
type Phase = 1 | 2 | 3 | 4;
interface Candidate {
	release_id: number;
	user_id: number;
	currency: string;
	wanted?: number;
}
interface UserRow {
	id: number;
	currency: string;
	token_enc: string;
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

/**
 * Round-robin across users: the n-th item of every user comes before the (n+1)-th of any user, so one
 * user's huge backlog cannot starve the others. `inner` yields (release_id, user_id, currency[, ...]) rows.
 * `?3` is the limit.
 */
const roundRobin = (inner: string, order: string) =>
	`SELECT t.release_id, t.user_id, t.currency, t.rn FROM (
		SELECT c.*, ROW_NUMBER() OVER (PARTITION BY c.user_id ORDER BY ${order}) AS rn FROM (${inner}) c
	) t ORDER BY t.rn, t.user_id LIMIT ?3`;

/** True for a pair whose fetch failed recently and is not due again yet (`now` is a numbered parameter). */
const backedOff = (release: string, currency: string, now = '?2') =>
	`EXISTS (SELECT 1 FROM fetch_backoff b WHERE b.release_id = ${release} AND b.currency = ${currency} AND b.retry_after > ${now})`;

/** A user that has a token and is not dead in this tick (`?1` is a JSON array of dead user ids). */
const usable = (alias: string) => `${alias}.token_enc IS NOT NULL AND ${alias}.id NOT IN (SELECT value FROM json_each(?1))`;

/**
 * "Priority 1 has something it can serve now": an unenriched release held (collection or wantlist) by a user
 * with a token whose (release, currency) pair is not in backoff. One row at most; binds the current instant.
 */
function guardPriority1(db: D1Database, now: string) {
	return db
		.prepare(
			`SELECT 1 AS x FROM releases r WHERE r.enriched_at IS NULL AND EXISTS (
				SELECT 1 FROM users u WHERE u.token_enc IS NOT NULL AND NOT ${backedOff('r.id', 'u.currency', '?1')} AND (
					EXISTS (SELECT 1 FROM collection_items ci WHERE ci.release_id = r.id AND ci.user_id = u.id)
					OR EXISTS (SELECT 1 FROM wants w WHERE w.release_id = r.id AND w.user_id = u.id))) LIMIT 1`
		)
		.bind(now)
		.first();
}

/**
 * Selects the next candidates of a phase with joins against `users` (the currency comes from the joined row),
 * so a statement binds a constant number of parameters however many users exist: the dead users as one JSON
 * array, `now`, the limit and, for some phases, a day or a cutoff. Pairs in backoff are left out. Only rows that
 * need work are numbered for the round-robin (priorities 1 to 3) or the oldest STALE_WINDOW of them (priority 4,
 * read through the release_prices(checked_at) index), so a large collection is never sorted as a whole.
 */
function selectCandidates(
	db: D1Database,
	phase: Phase,
	dead: number[],
	at: { now: string; day: string; staleBefore: string },
	limit: number
) {
	const deadJson = JSON.stringify(dead);
	if (phase === 1) {
		// Starts from the (indexed) pending releases, so a tick with nothing pending reads next to nothing.
		const inner = `SELECT r.id AS release_id, MIN(u.id) AS user_id, u.currency AS currency
			FROM releases r JOIN users u ON ${usable('u')}
			WHERE r.enriched_at IS NULL AND NOT ${backedOff('r.id', 'u.currency')} AND (
				EXISTS (SELECT 1 FROM collection_items ci WHERE ci.release_id = r.id AND ci.user_id = u.id)
				OR EXISTS (SELECT 1 FROM wants w WHERE w.release_id = r.id AND w.user_id = u.id))
			GROUP BY r.id`;
		// "wanted": some usable user with this currency wants the release, so today's snapshot is written too.
		const sql = `SELECT x.release_id, x.user_id, x.currency,
			EXISTS (SELECT 1 FROM wants w2 JOIN users u2 ON u2.id = w2.user_id AND ${usable('u2')}
				WHERE w2.release_id = x.release_id AND u2.currency = x.currency) AS wanted
			FROM (${roundRobin(inner, 'c.release_id')}) x ORDER BY x.rn, x.user_id`;
		return db.prepare(sql).bind(deadJson, at.now, limit);
	}
	if (phase === 2) {
		const inner = `SELECT w.release_id AS release_id, MIN(u.id) AS user_id, u.currency AS currency
			FROM wants w JOIN users u ON u.id = w.user_id AND ${usable('u')}
			WHERE NOT EXISTS (SELECT 1 FROM price_snapshots s WHERE s.release_id = w.release_id AND s.currency = u.currency AND s.day = ?4)
			AND NOT ${backedOff('w.release_id', 'u.currency')}
			GROUP BY w.release_id, u.currency`;
		return db.prepare(roundRobin(inner, 'c.release_id')).bind(deadJson, at.now, limit, at.day);
	}
	if (phase === 3) {
		const inner = `SELECT ci.release_id AS release_id, u.id AS user_id, u.currency AS currency, '' AS checked_at
			FROM users u JOIN collection_items ci ON ci.user_id = u.id
			WHERE ${usable('u')}
			AND NOT EXISTS (SELECT 1 FROM release_prices rp WHERE rp.release_id = ci.release_id AND rp.currency = u.currency)
			AND NOT ${backedOff('ci.release_id', 'u.currency')}
			GROUP BY u.id, ci.release_id`;
		return db.prepare(roundRobin(inner, 'c.checked_at, c.release_id')).bind(deadJson, at.now, limit);
	}
	const inner = `SELECT rp.release_id AS release_id, u.id AS user_id, rp.currency AS currency, rp.checked_at AS checked_at
		FROM release_prices rp JOIN users u ON u.currency = rp.currency AND ${usable('u')}
		WHERE rp.checked_at < ?4
		AND EXISTS (SELECT 1 FROM collection_items ci WHERE ci.user_id = u.id AND ci.release_id = rp.release_id)
		AND NOT ${backedOff('rp.release_id', 'rp.currency')}
		ORDER BY rp.checked_at LIMIT ${STALE_WINDOW}`;
	return db.prepare(roundRobin(inner, 'c.checked_at, c.release_id')).bind(deadJson, at.now, limit, at.staleBefore);
}

/** Everything a tick learned, written in a few multi-row statements at the end. */
class Writes {
	enrich: { id: number; country: string | null }[] = [];
	marked: number[] = [];
	prices = new Map<string, PriceRow>();
	snapshots = new Map<string, PriceRow>();
	/** Pairs whose fetch failed in a way worth retrying later (5xx, network, malformed body). */
	failed = new Map<string, { releaseId: number; currency: string }>();
	/** Pairs that are settled (priced, or answered with a 4xx): their backoff row, if any, goes away. */
	cleared = new Map<string, { releaseId: number; currency: string }>();

	addPrice(p: PriceRow, snapshot: boolean) {
		const key = `${p.releaseId}:${p.currency}`;
		this.prices.set(key, p);
		this.cleared.set(key, p);
		if (snapshot) this.snapshots.set(key, p);
	}

	addFailure(releaseId: number, currency: string) {
		this.failed.set(`${releaseId}:${currency}`, { releaseId, currency });
	}

	statements(db: D1Database, now: Date, day: string, prune: boolean): D1PreparedStatement[] {
		const checkedAt = now.toISOString();
		const out: D1PreparedStatement[] = [];
		// country and enriched_at only: no other release column (search_text included) is touched, and a
		// known country is kept when Discogs reports none.
		for (const rows of chunks(this.enrich, ENRICH_PER_STATEMENT)) {
			out.push(
				db
					.prepare(
						`UPDATE releases SET country = COALESCE(CASE id ${placeholders(rows.length, 'WHEN ? THEN ?', ' ')} END, country), enriched_at = ?
						 WHERE id IN (${placeholders(rows.length, '?')})`
					)
					.bind(...rows.flatMap((r) => [r.id, r.country]), checkedAt, ...rows.map((r) => r.id))
			);
		}
		for (const ids of chunks(this.marked, MARK_PER_STATEMENT)) {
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
		if (prune) {
			const before = new Date(now.getTime() - PRUNE_BACKOFF_DAYS * DAY_MS).toISOString();
			out.push(db.prepare('DELETE FROM fetch_backoff WHERE retry_after < ?').bind(before));
		}
		return out;
	}
}

/**
 * One scheduled run: at most `budget` Discogs calls, in priority order (1 enrichment, 2 daily want
 * snapshots, 3 collection releases never priced, 4 stale collection prices). Priority 1 runs behind a
 * one-row guard; priorities 2 to 4 only on ticks whose UTC minute is divisible by 10, so an idle tick costs
 * one statement. Never throws; failures are counted and logged as codes only.
 */
export async function runTick(
	env: TickEnv,
	now: Date,
	budget: number = DEFAULT_BUDGET,
	transport: TickTransport = {}
): Promise<TickResult> {
	const db = env.DB;
	const checkedAt = now.toISOString();
	const day = checkedAt.slice(0, 10);
	const at = { now: checkedAt, day, staleBefore: new Date(now.getTime() - STALE_PRICE_DAYS * DAY_MS).toISOString() };
	const writes = new Writes();
	const failures = new Map<string, number>();
	const fail = (code: string) => failures.set(code, (failures.get(code) ?? 0) + 1);
	const dead = new Set<number>();
	const attempted = new Set<string>();
	const clients = new Map<number, DiscogsClient>();
	let remaining = Math.max(0, Math.floor(budget));
	let priced = 0;
	let enriched = 0;
	let stop: 'rate' | undefined;

	async function clientOf(user: UserRow): Promise<DiscogsClient | undefined> {
		let client = clients.get(user.id);
		if (client) return client;
		try {
			client = await clientFor(env, { tokenEnc: user.token_enc }, { fetch: transport.fetch, sleep: transport.sleep });
			clients.set(user.id, client);
			return client;
		} catch {
			fail('decrypt'); // treated like a 401 for this user
			dead.add(user.id);
			return undefined;
		}
	}

	async function runPhase(phase: Phase): Promise<void> {
		let again = true;
		while (again && remaining > 0 && !stop && users.size > dead.size) {
			again = false;
			const { results } = await selectCandidates(db, phase, [...dead], at, remaining + attempted.size).all<Candidate>();
			for (const c of results) {
				if (remaining <= 0 || stop) break;
				const key = `${c.release_id}:${c.currency}`;
				if (attempted.has(key)) continue;
				const user = users.get(c.user_id)!;
				if (dead.has(c.user_id)) {
					again = true;
					break;
				}
				const client = await clientOf(user);
				if (!client) {
					again = true; // the user just died: select again without them
					break;
				}
				attempted.add(key);
				remaining--;
				const empty: PriceRow = { releaseId: c.release_id, currency: c.currency, lowestPrice: null, numForSale: 0 };
				try {
					const { data, rate } = await client.get<Record<string, unknown>>(`/releases/${c.release_id}`, { curr_abbr: c.currency });
					if (typeof data !== 'object' || data === null || data.id !== c.release_id) {
						// Not the release we asked for: write nothing and retry later.
						fail('invalid');
						writes.addFailure(c.release_id, c.currency);
					} else {
						// A valid body without price fields means "none for sale".
						const country = typeof data.country === 'string' && data.country ? data.country : null;
						priced++;
						if (phase === 1) {
							writes.enrich.push({ id: c.release_id, country });
							enriched++;
						}
						// A wanted release also gets today's snapshot, so the same pair is not fetched again today.
						writes.addPrice(
							{
								...empty,
								lowestPrice: typeof data.lowest_price === 'number' ? data.lowest_price : null,
								numForSale: typeof data.num_for_sale === 'number' ? data.num_for_sale : 0
							},
							phase === 2 || (phase === 1 && !!c.wanted)
						);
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
						dead.add(c.user_id);
						attempted.delete(key); // another user may still price it
						again = true;
						break;
					} else if (status === 404 || status === 410) {
						// Gone from Discogs. Mark the release and record "no market data" for the pair (and today's
						// snapshot when it is wanted), or it would be fetched again every tick.
						fail(String(status));
						writes.marked.push(c.release_id);
						if (phase === 1) enriched++;
						writes.addPrice(empty, phase === 2 || (phase === 1 && !!c.wanted));
					} else {
						// 5xx, network error or any other 4xx (403, 400...): back this pair off, write nothing.
						fail(status ? String(status) : 'net');
						writes.addFailure(c.release_id, c.currency);
					}
				}
			}
		}
	}

	const slow = now.getUTCMinutes() % SLOW_PHASE_EVERY_MINUTES === 0;
	let phases: Phase[] = [];
	const users = new Map<number, UserRow>();
	try {
		let pending = false;
		try {
			pending = Boolean(await guardPriority1(db, checkedAt));
		} catch {
			console.error(`${LOG} d1_error=guard`);
		}
		phases = [...(pending ? [1 as const] : []), ...(slow ? ([2, 3, 4] as const) : [])];
		if (phases.length) {
			const { results } = await db.prepare('SELECT id, currency, token_enc FROM users WHERE token_enc IS NOT NULL').all<UserRow>();
			for (const u of results) users.set(u.id, u);
		}
	} catch {
		console.error(`${LOG} d1_error=users`);
		phases = [];
	}

	for (const phase of phases) {
		// A D1 error in one phase is logged with its number; the later phases are still attempted.
		try {
			await runPhase(phase);
		} catch {
			console.error(`${LOG} d1_error=p${phase}`); // fixed text: a D1 error message may carry SQL or values
		}
	}

	try {
		const statements = writes.statements(db, now, day, slow);
		if (statements.length) await db.batch(statements);
	} catch {
		console.error(`${LOG} write_failed`);
		enriched = 0;
		priced = 0;
	}
	if (failures.size || dead.size) {
		const codes = [...failures].map(([code, n]) => `${code}:${n}`).join(',');
		console.warn(`${LOG} failed=${[...failures.values()].reduce((a, b) => a + b, 0)} codes=${codes || 'none'} dead_users=${dead.size}`);
	}
	return { enriched, priced, stoppedBy: stop ?? (remaining <= 0 ? 'budget' : 'empty') };
}
