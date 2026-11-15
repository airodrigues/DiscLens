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
	enriched: number;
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
/** Stop the tick when Discogs says fewer calls than this are left in the current minute. */
const RATE_FLOOR = 5;
const DAY_MS = 86_400_000;
const LOG = '[disclens:tick]';

// D1 allows at most 100 bound parameters per statement: rows per multi-row statement.
const ENRICH_PER_STATEMENT = 30; // 3 params per row + 1
const MARK_PER_STATEMENT = 90;
const PRICES_PER_STATEMENT = 18; // 5 params per row

type Phase = 1 | 2 | 3;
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
 */
const roundRobin = (inner: string, order: string) =>
	`SELECT t.release_id, t.user_id, t.currency, t.rn FROM (
		SELECT c.*, ROW_NUMBER() OVER (PARTITION BY c.user_id ORDER BY ${order}) AS rn FROM (${inner}) c
	) t ORDER BY t.rn, t.user_id LIMIT ?`;

/** Selects the next candidates of a phase for users that have a token and are not dead in this tick. */
function selectCandidates(db: D1Database, phase: Phase, dead: number[], day: string, staleBefore: string, limit: number) {
	const skip = (alias: string) => (dead.length ? ` AND ${alias}.id NOT IN (${placeholders(dead.length, '?')})` : '');
	const withToken = (alias: string) => `${alias}.token_enc IS NOT NULL${skip(alias)}`;
	if (phase === 1) {
		// Starts from the (indexed) pending releases, so an idle tick reads next to nothing.
		const inner = `SELECT r.id AS release_id, MIN(u.id) AS user_id, u.currency AS currency
			FROM releases r JOIN users u ON ${withToken('u')}
			WHERE r.enriched_at IS NULL AND (
				EXISTS (SELECT 1 FROM collection_items ci WHERE ci.release_id = r.id AND ci.user_id = u.id)
				OR EXISTS (SELECT 1 FROM wants w WHERE w.release_id = r.id AND w.user_id = u.id))
			GROUP BY r.id`;
		// "wanted": some usable user with this currency wants the release, so today's snapshot is written too.
		// Placeholders bind in text order: the wanted check first, then the inner query, then the limit.
		const sql = `SELECT x.release_id, x.user_id, x.currency,
			EXISTS (SELECT 1 FROM wants w2 JOIN users u2 ON u2.id = w2.user_id AND ${withToken('u2')}
				WHERE w2.release_id = x.release_id AND u2.currency = x.currency) AS wanted
			FROM (${roundRobin(inner, 'c.release_id')}) x ORDER BY x.rn, x.user_id`;
		return db.prepare(sql).bind(...dead, ...dead, limit);
	}
	if (phase === 2) {
		const inner = `SELECT w.release_id AS release_id, MIN(u.id) AS user_id, u.currency AS currency
			FROM wants w JOIN users u ON u.id = w.user_id AND ${withToken('u')}
			WHERE NOT EXISTS (SELECT 1 FROM price_snapshots s WHERE s.release_id = w.release_id AND s.currency = u.currency AND s.day = ?)
			GROUP BY w.release_id, u.currency`;
		return db.prepare(roundRobin(inner, 'c.release_id')).bind(...dead, day, limit);
	}
	const inner = `SELECT ci.release_id AS release_id, MIN(u.id) AS user_id, u.currency AS currency, rp.checked_at AS checked_at
		FROM collection_items ci JOIN users u ON u.id = ci.user_id AND ${withToken('u')}
		LEFT JOIN release_prices rp ON rp.release_id = ci.release_id AND rp.currency = u.currency
		WHERE rp.checked_at IS NULL OR rp.checked_at < ?
		GROUP BY ci.release_id, u.currency`;
	return db.prepare(roundRobin(inner, 'c.checked_at, c.release_id')).bind(...dead, staleBefore, limit);
}

/** Everything a tick learned, written in a few multi-row statements at the end. */
class Writes {
	enrich: { id: number; country: string | null }[] = [];
	marked: number[] = [];
	prices = new Map<string, PriceRow>();
	snapshots = new Map<string, PriceRow>();

	addPrice(p: PriceRow, snapshot: boolean) {
		const key = `${p.releaseId}:${p.currency}`;
		this.prices.set(key, p);
		if (snapshot) this.snapshots.set(key, p);
	}

	statements(db: D1Database, checkedAt: string, day: string): D1PreparedStatement[] {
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
		return out;
	}
}

/**
 * One scheduled run: at most `budget` Discogs calls, in priority order (1 enrichment, 2 daily want
 * snapshots, 3 stale collection prices). Never throws; failures are counted and logged as codes only.
 * `enriched` counts releases that got `enriched_at` in this run (a 404 included: it is not retried).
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
	const staleBefore = new Date(now.getTime() - STALE_PRICE_DAYS * DAY_MS).toISOString();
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

	async function clientOf(userId: number, users: Map<number, UserRow>): Promise<DiscogsClient | undefined> {
		let client = clients.get(userId);
		if (client) return client;
		try {
			client = await clientFor(env, { tokenEnc: users.get(userId)!.token_enc }, { fetch: transport.fetch, sleep: transport.sleep });
			clients.set(userId, client);
			return client;
		} catch {
			fail('decrypt'); // treated like a 401 for this user
			dead.add(userId);
			return undefined;
		}
	}

	try {
		const { results: userRows } = await db
			.prepare('SELECT id, currency, token_enc FROM users WHERE token_enc IS NOT NULL')
			.all<UserRow>();
		const users = new Map(userRows.map((u) => [u.id, u]));

		for (const phase of [1, 2, 3] as const) {
			let again = true;
			while (again && remaining > 0 && !stop && users.size > dead.size) {
				again = false;
				const { results } = await selectCandidates(db, phase, [...dead], day, staleBefore, remaining + attempted.size).all<Candidate>();
				for (const c of results) {
					if (remaining <= 0 || stop) break;
					const key = `${c.release_id}:${c.currency}`;
					if (attempted.has(key)) continue;
					if (dead.has(c.user_id)) {
						again = true;
						break;
					}
					const client = await clientOf(c.user_id, users);
					if (!client) {
						again = true; // the user just died: select again without them
						break;
					}
					attempted.add(key);
					remaining--;
					try {
						const { data, rate } = await client.get<Record<string, unknown>>(`/releases/${c.release_id}`, { curr_abbr: c.currency });
						const country = typeof data.country === 'string' && data.country ? data.country : null;
						const row: PriceRow = {
							releaseId: c.release_id,
							currency: c.currency,
							lowestPrice: typeof data.lowest_price === 'number' ? data.lowest_price : null,
							numForSale: typeof data.num_for_sale === 'number' ? data.num_for_sale : 0
						};
						priced++;
						if (phase === 1) {
							writes.enrich.push({ id: c.release_id, country });
							enriched++;
						}
						// A wanted release also gets today's snapshot, so the same pair is not fetched again today.
						writes.addPrice(row, phase === 2 || (phase === 1 && !!c.wanted));
						const known = rate.limit !== 0 || rate.used !== 0 || rate.remaining !== 0;
						if (known && rate.remaining < RATE_FLOOR) stop = 'rate';
					} catch (err) {
						if (!(err instanceof DiscogsError)) {
							fail('net');
						} else if (err.status === 429) {
							fail('429');
							stop = 'rate';
						} else if (err.status === 401) {
							fail('401');
							dead.add(c.user_id);
							attempted.delete(key); // another user may still price it
							again = true;
							break;
						} else if (err.status === 404) {
							fail('404');
							writes.marked.push(c.release_id); // gone from Discogs: never retried
							if (phase === 1) enriched++;
							// No market data: record that for the pair, or it would be fetched every minute.
							if (phase !== 1) writes.addPrice({ releaseId: c.release_id, currency: c.currency, lowestPrice: null, numForSale: 0 }, phase === 2);
						} else {
							fail(String(err.status));
						}
					}
				}
			}
		}
	} catch {
		console.error(`${LOG} d1_error=1`); // fixed text: a D1 error message may carry SQL or values
	}

	try {
		const statements = writes.statements(db, checkedAt, day);
		if (statements.length) await db.batch(statements);
	} catch {
		console.error(`${LOG} d1_error=1`);
	}
	if (failures.size || dead.size) {
		const codes = [...failures].map(([code, n]) => `${code}:${n}`).join(',');
		console.warn(`${LOG} failed=${[...failures.values()].reduce((a, b) => a + b, 0)} codes=${codes || 'none'} dead_users=${dead.size}`);
	}
	return { enriched, priced, stoppedBy: stop ?? (remaining <= 0 ? 'budget' : 'empty') };
}
