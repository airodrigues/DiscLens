// Scheduled job: cleanup only. Countries and prices are fetched by the browser worker (src/lib/server/work.ts); this
// Worker never calls Discogs and holds no Discogs secret. Runs from a separate cron Worker, so imports are relative only
// (no $app/*, no $lib/*, no cloudflare:workers).
//
// One db.batch() of index-driven deletions:
//   - expired sessions;
//   - price snapshots older than 90 days;
//   - fetch_backoff rows 30 days past their retry_after;
//   - expired device codes, and device-code failure windows older than a day;
//   - accounts (with a token) that have no session left and have not synced for 30 days, with all their data
//     (foreign keys cascade). A session lives 365 days, so an account only gets here after a year without use, or after
//     its owner logged out everywhere (logout deletes the session) and never came back for a month;
//   - accounts (with a token) that never finished a first sync and are more than two days old, session or not (the login
//     takes a token on trust, so a script can mint accounts; they and their sessions go).
const DAY_MS = 86_400_000;
const PRUNE_SNAPSHOT_DAYS = 90;
const PRUNE_BACKOFF_DAYS = 30;
const ORPHAN_ACCOUNT_DAYS = 30;
const NEVER_SYNCED_DAYS = 2;
const LOG = '[disclens:tick]';

export interface TickEnv {
	DB: D1Database;
}
export interface TickResult {
	ok: boolean;
}

/** One cleanup run. Never throws; a failure is logged as a fixed code only. */
export async function runTick(env: TickEnv, now: Date): Promise<TickResult> {
	const db = env.DB;
	const at = now.toISOString();
	const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
	try {
		await db.batch([
			db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(at),
			db.prepare('DELETE FROM price_snapshots WHERE day < ?').bind(before(PRUNE_SNAPSHOT_DAYS).slice(0, 10)),
			db.prepare('DELETE FROM fetch_backoff WHERE retry_after < ?').bind(before(PRUNE_BACKOFF_DAYS)),
			db.prepare('DELETE FROM device_codes WHERE expires_at <= ?').bind(at),
			// The window key is the ISO time up to the tens-of-minutes digit (see redeemDeviceCode).
			db.prepare('DELETE FROM device_code_failures WHERE window < ?').bind(before(1).slice(0, 15)),
			db
				.prepare(
					`DELETE FROM users WHERE token_enc IS NOT NULL AND created_at < ?1 AND COALESCE(last_sync_at, created_at) < ?1
					   AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = users.id)`
				)
				.bind(before(ORPHAN_ACCOUNT_DAYS)),
			// A first sync that is still moving (a step within the same window) is not abandoned, however slowly it goes.
			db
				.prepare(
					`DELETE FROM users WHERE token_enc IS NOT NULL AND last_sync_at IS NULL AND created_at < ?1
					   AND NOT EXISTS (SELECT 1 FROM sync_state WHERE user_id = users.id AND updated_at > ?1)`
				)
				.bind(before(NEVER_SYNCED_DAYS))
		]);
		return { ok: true };
	} catch {
		console.error(`${LOG} write_failed`); // fixed text: a D1 error message may carry SQL or values
		return { ok: false };
	}
}
