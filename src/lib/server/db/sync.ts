// D1 access for the resumable sync. Relative imports only (no $app/*, no cloudflare:workers).
import type { CollectionValue, ReleaseSummary } from '../../types';
import { normalizeText } from '../../text';
import { badgeUpdateStatement } from './badge';
import type { SyncPhase, SyncProgress } from '../sync';

export type SyncState = SyncProgress;
type Next = Pick<SyncState, 'phase' | 'page' | 'pages'>;

interface StateRow {
	phase: string;
	page: number;
	pages: number | null;
	error: string | null;
}

const toState = (r: StateRow): SyncState => ({
	phase: r.phase as SyncPhase,
	page: r.page,
	pages: r.pages,
	error: r.error
});

export async function getSyncState(db: D1Database, userId: number): Promise<SyncState | null> {
	const row = await db
		.prepare('SELECT phase, page, pages, error FROM sync_state WHERE user_id = ?')
		.bind(userId)
		.first<StateRow>();
	return row ? toState(row) : null;
}

/**
 * Takes the per-user step lock; `now` doubles as the lock token that fences every later write of the step.
 * A fresh sync starts when there is no row, the phase is `done`, or the state is older than
 * `resumeAfter` (an ISO instant: resuming a stale sync would trust page numbers and `seen` markers of a
 * list that has moved on). Otherwise a previous error is cleared so the same page is retried. Returns null
 * when another step holds a lock younger than `lockStaleBefore`, which also covers two callers racing to
 * create the row.
 */
export async function claimSyncStep(
	db: D1Database,
	userId: number,
	now: string,
	lockStaleBefore: string,
	resumeAfter: string
): Promise<SyncState | null> {
	const created = await db
		.prepare(
			`INSERT OR IGNORE INTO sync_state (user_id, phase, page, pages, error, updated_at, locked_at)
			 VALUES (?, 'folders', 1, NULL, NULL, ?, ?)`
		)
		.bind(userId, now, now)
		.run();
	if (created.meta.changes === 1) return { phase: 'folders', page: 1, pages: null, error: null };
	const claimed = await db
		.prepare(
			`UPDATE sync_state SET locked_at = ?1, updated_at = ?1, error = NULL,
			   phase = CASE WHEN phase = 'done' OR updated_at < ?4 THEN 'folders' ELSE phase END,
			   page = CASE WHEN phase = 'done' OR updated_at < ?4 THEN 1 ELSE page END,
			   pages = CASE WHEN phase = 'done' OR updated_at < ?4 THEN NULL ELSE pages END,
			   restarts = CASE WHEN phase = 'done' OR updated_at < ?4 THEN 0 ELSE restarts END
			 WHERE user_id = ?2 AND (locked_at IS NULL OR locked_at < ?3)`
		)
		.bind(now, userId, lockStaleBefore, resumeAfter)
		.run();
	if (claimed.meta.changes === 0) return null;
	return getSyncState(db, userId);
}

/**
 * Releases the lock and records the failure; phase and page stay so the next call retries the same step.
 * Only applies while `lock` is still the one this step claimed.
 */
export async function failSyncStep(
	db: D1Database,
	userId: number,
	code: string,
	now: string,
	lock: string
): Promise<void> {
	await db
		.prepare('UPDATE sync_state SET error = ?, updated_at = ?, locked_at = NULL WHERE user_id = ? AND locked_at = ?')
		.bind(code, now, userId, lock)
		.run();
}

/** A sync may start over this many times because a later page vanished; after that the step fails instead. */
export const MAX_RESTARTS = 2;

/**
 * Sends the sync back to the folders phase and releases the lock, counting the restart. 'limit' when the
 * restart budget is spent (nothing changed, the lock is still held), 'lost' when this step no longer holds the lock.
 */
export async function restartSync(
	db: D1Database,
	userId: number,
	now: string,
	lock: string
): Promise<'restarted' | 'limit' | 'lost'> {
	const r = await db
		.prepare(
			`UPDATE sync_state SET phase = 'folders', page = 1, pages = NULL, error = NULL, updated_at = ?,
			   locked_at = NULL, restarts = restarts + 1
			 WHERE user_id = ? AND locked_at = ? AND restarts < ?`
		)
		.bind(now, userId, lock, MAX_RESTARTS)
		.run();
	if (r.meta.changes === 1) return 'restarted';
	const held = await db.prepare('SELECT 1 AS x FROM sync_state WHERE user_id = ? AND locked_at = ?').bind(userId, lock).first();
	return held ? 'limit' : 'lost';
}

// Fenced: applies only while this step still holds the lock it claimed. A step whose lock was taken over
// changes nothing and leaves the newer lock alone; its row upserts are idempotent and may stand.
function advance(db: D1Database, userId: number, next: Next, now: string, lock: string) {
	return db
		.prepare(
			'UPDATE sync_state SET phase = ?, page = ?, pages = ?, error = NULL, updated_at = ?, locked_at = NULL WHERE user_id = ? AND locked_at = ?'
		)
		.bind(next.phase, next.page, next.pages, now, userId, lock);
}

const HOLDS_LOCK = 'EXISTS (SELECT 1 FROM sync_state WHERE user_id = ? AND locked_at = ?)';

/** Runs the batch atomically; true when its final (fenced) state update applied. */
async function applied(db: D1Database, statements: D1PreparedStatement[]): Promise<boolean> {
	const results = await db.batch(statements);
	return results[results.length - 1].meta.changes === 1;
}

export interface FolderInput {
	id: number;
	name: string;
	count: number;
}

/**
 * Replaces the user's folders and moves on, in one batch. `currency` (the validated profile currency, or null) is
 * applied in the same fenced batch: when it differs from the stored one, the prices go and the currency changes.
 */
export async function commitFolders(
	db: D1Database,
	userId: number,
	folders: FolderInput[],
	next: Next,
	now: string,
	lock: string,
	currency: string | null = null
): Promise<boolean> {
	return applied(db, [
		...(currency
			? [
					...['release_prices', 'price_snapshots', 'fetch_backoff'].map((table) =>
						db
							.prepare(`DELETE FROM ${table} WHERE user_id = ? AND ${HOLDS_LOCK} AND (SELECT currency FROM users WHERE id = ?) <> ?`)
							.bind(userId, userId, lock, userId, currency)
					),
					db.prepare(`UPDATE users SET currency = ? WHERE id = ? AND ${HOLDS_LOCK}`).bind(currency, userId, userId, lock)
				]
			: []),
		db.prepare(`DELETE FROM folders WHERE user_id = ? AND ${HOLDS_LOCK}`).bind(userId, userId, lock),
		...folders.map((f) =>
			db
				.prepare(`INSERT INTO folders (user_id, id, name, count) SELECT ?, ?, ?, ? WHERE ${HOLDS_LOCK}`)
				.bind(userId, f.id, f.name, f.count, userId, lock)
		),
		advance(db, userId, next, now, lock)
	]);
}

// D1 allows at most 100 bound parameters per statement, and the free plan counts statements per Worker
// invocation, so rows go in multi-row statements: 7 releases x 13 params, 20 items x 5, 30 wants x 3.
const RELEASES_PER_STATEMENT = 7;
const ITEMS_PER_STATEMENT = 20;
const WANTS_PER_STATEMENT = 30;

function chunks<T>(rows: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
	return out;
}

/** Last row wins: a multi-row upsert must not carry the same key twice. */
function uniqueBy<T>(rows: T[], key: (r: T) => number): T[] {
	return [...new Map(rows.map((r) => [key(r), r])).values()];
}

/** Deletes this user's releases rows that neither their collection nor their wantlist references any more (fenced). */
function sweepOrphanReleases(db: D1Database, userId: number, lock: string) {
	return db
		.prepare(
			`DELETE FROM releases WHERE user_id = ?1
			 AND EXISTS (SELECT 1 FROM sync_state WHERE user_id = ?1 AND locked_at = ?2)
			 AND id NOT IN (SELECT release_id FROM collection_items WHERE user_id = ?1)
			 AND id NOT IN (SELECT release_id FROM wants WHERE user_id = ?1)`
		)
		.bind(userId, lock);
}

const placeholders = (rows: number, perRow: string) => Array(rows).fill(perRow).join(', ');

/**
 * The ids this phase has confirmed so far live in sync_state.seen_ids (comma separated), so a row never has to be
 * rewritten just to be marked: an unchanged row costs no write at all. Fenced like every state write.
 */
function recordSeen(db: D1Database, userId: number, ids: number[], first: boolean, lock: string) {
	const csv = ids.join(',');
	return db
		.prepare(
			`UPDATE sync_state SET seen_ids = CASE WHEN ?3 THEN ?4 WHEN ?4 = '' THEN seen_ids WHEN seen_ids = '' THEN ?4
			   ELSE seen_ids || ',' || ?4 END
			 WHERE user_id = ?1 AND locked_at = ?2`
		)
		.bind(userId, lock, first ? 1 : 0, csv);
}
const SEEN = `json_each('[' || (SELECT seen_ids FROM sync_state WHERE user_id = ?1) || ']')`;
/** Deletes the rows of `table` (keyed by `key`) that the phase did not see, when exactly `?2` distinct ones were seen and the lock (`?3`) is still ours. */
function sweepUnseen(db: D1Database, userId: number, table: 'collection_items' | 'wants', key: 'instance_id' | 'release_id', total: number, lock: string) {
	return db
		.prepare(
			`DELETE FROM ${table} WHERE user_id = ?1 AND ${key} NOT IN (SELECT value FROM ${SEEN})
			 AND (SELECT COUNT(*) FROM ${table} WHERE user_id = ?1 AND ${key} IN (SELECT value FROM ${SEEN})) = ?2
			 AND EXISTS (SELECT 1 FROM sync_state WHERE user_id = ?1 AND locked_at = ?3)`
		)
		.bind(userId, total, lock);
}

// country and enriched_at are not in basic_information: they are never written here, so a value
// filled in later (by the enrichment job) survives every re-sync.
function upsertReleases(db: D1Database, userId: number, releases: ReleaseSummary[]) {
	return chunks(uniqueBy(releases, (r) => r.id), RELEASES_PER_STATEMENT).map((rows) =>
		db
			.prepare(
				`INSERT INTO releases (user_id, id, master_id, title, artist, year, format, format_text, genres, styles, label, thumb, search_text)
				 VALUES ${placeholders(rows.length, '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')}
				 ON CONFLICT(user_id, id) DO UPDATE SET master_id = excluded.master_id, title = excluded.title,
				   artist = excluded.artist, year = excluded.year, format = excluded.format,
				   format_text = excluded.format_text, genres = excluded.genres, styles = excluded.styles,
				   label = excluded.label, thumb = excluded.thumb, search_text = excluded.search_text
				 WHERE releases.master_id IS NOT excluded.master_id OR releases.title IS NOT excluded.title
				   OR releases.artist IS NOT excluded.artist OR releases.year IS NOT excluded.year
				   OR releases.format IS NOT excluded.format OR releases.format_text IS NOT excluded.format_text
				   OR releases.genres IS NOT excluded.genres OR releases.styles IS NOT excluded.styles
				   OR releases.label IS NOT excluded.label OR releases.thumb IS NOT excluded.thumb
				   OR releases.search_text IS NOT excluded.search_text`
			)
			.bind(
				...rows.flatMap((r) => [
					userId,
					r.id,
					r.masterId,
					r.title,
					r.artist,
					r.year,
					r.format,
					r.formatText,
					JSON.stringify(r.genres),
					JSON.stringify(r.styles),
					r.label,
					r.thumb,
					normalizeText(`${r.title} ${r.artist}`)
				])
			)
	);
}

export interface PageCommit {
	/** First page of the phase: the list of ids seen so far starts over. */
	first: boolean;
	/** Last page of the phase: remove the rows whose id was not seen, if the count of seen rows is consistent. */
	last: boolean;
	/** `pagination.items` of this response: the sweep only runs when exactly this many rows were seen. */
	total: number;
	next: Next;
}

export interface CollectionEntry {
	release: ReleaseSummary;
	instanceId: number;
	folderId: number;
	dateAdded: string;
}

/**
 * Writes one collection page (one row per instance) in one atomic batch. An interrupted phase never
 * deletes anything, and neither does a phase whose seen-count disagrees with the total Discogs reports.
 * Returns false when this step no longer holds the lock (nothing of the state was written).
 */
export async function commitCollectionPage(
	db: D1Database,
	userId: number,
	entries: CollectionEntry[],
	c: PageCommit,
	now: string,
	lock: string
): Promise<boolean> {
	const items = chunks(uniqueBy(entries, (e) => e.instanceId), ITEMS_PER_STATEMENT).map((rows) =>
		db
			.prepare(
				`INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added)
				 VALUES ${placeholders(rows.length, '(?, ?, ?, ?, ?)')}
				 ON CONFLICT(user_id, instance_id) DO UPDATE SET release_id = excluded.release_id,
				   folder_id = excluded.folder_id, date_added = excluded.date_added
				 WHERE collection_items.release_id IS NOT excluded.release_id
				   OR collection_items.folder_id IS NOT excluded.folder_id OR collection_items.date_added IS NOT excluded.date_added`
			)
			.bind(...rows.flatMap((e) => [userId, e.instanceId, e.release.id, e.folderId, e.dateAdded]))
	);
	return applied(db, [
		recordSeen(db, userId, [...new Set(entries.map((e) => e.instanceId))], c.first, lock),
		...upsertReleases(
			db,
			userId,
			entries.map((e) => e.release)
		),
		...items,
		...(c.last
			? [sweepUnseen(db, userId, 'collection_items', 'instance_id', c.total, lock), sweepOrphanReleases(db, userId, lock)]
			: []),
		advance(db, userId, c.next, now, lock)
	]);
}

export interface WantEntry {
	release: ReleaseSummary;
	dateAdded: string;
}

export async function commitWantsPage(
	db: D1Database,
	userId: number,
	entries: WantEntry[],
	c: PageCommit,
	now: string,
	lock: string
): Promise<boolean> {
	const wants = chunks(uniqueBy(entries, (e) => e.release.id), WANTS_PER_STATEMENT).map((rows) =>
		db
			.prepare(
				`INSERT INTO wants (user_id, release_id, date_added) VALUES ${placeholders(rows.length, '(?, ?, ?)')}
				 ON CONFLICT(user_id, release_id) DO UPDATE SET date_added = excluded.date_added
				 WHERE wants.date_added IS NOT excluded.date_added`
			)
			.bind(...rows.flatMap((e) => [userId, e.release.id, e.dateAdded]))
	);
	return applied(db, [
		recordSeen(db, userId, [...new Set(entries.map((e) => e.release.id))], c.first, lock),
		...upsertReleases(
			db,
			userId,
			entries.map((e) => e.release)
		),
		...wants,
		...(c.last
			? [sweepUnseen(db, userId, 'wants', 'release_id', c.total, lock), sweepOrphanReleases(db, userId, lock)]
			: []),
		advance(db, userId, c.next, now, lock)
	]);
}

/** Stores the collection value, stamps users.last_sync_at and marks the sync done. */
export async function commitValue(
	db: D1Database,
	userId: number,
	v: Omit<CollectionValue, 'fetchedAt'>,
	now: string,
	lock: string
): Promise<boolean> {
	return applied(db, [
		db
			.prepare(
				`INSERT INTO collection_value (user_id, minimum, median, maximum, fetched_at) SELECT ?, ?, ?, ?, ?
				 WHERE ${HOLDS_LOCK}
				 ON CONFLICT(user_id) DO UPDATE SET minimum = excluded.minimum, median = excluded.median,
				   maximum = excluded.maximum, fetched_at = excluded.fetched_at`
			)
			.bind(userId, v.minimum, v.median, v.maximum, now, userId, lock),
		db.prepare(`UPDATE users SET last_sync_at = ?, work_scan_after = NULL, work_p2_after = NULL, work_p3_after = 0 WHERE id = ? AND ${HOLDS_LOCK}`).bind(now, userId, userId, lock),
		// Only a sync that reaches 'done' (the whole collection was read) touches the badge.
		badgeUpdateStatement(db, userId, { sql: HOLDS_LOCK, binds: [userId, lock] }),
		advance(db, userId, { phase: 'done', page: 1, pages: null }, now, lock)
	]);
}

/**
 * Deletes the user's prices, snapshots and fetch backoff. Run in the same batch that changes `users.currency`, so no
 * price in the old currency is ever shown (prices carry no currency of their own: they are in the user's current one).
 */
export function clearUserPrices(db: D1Database, userId: number): D1PreparedStatement[] {
	return [
		...['release_prices', 'price_snapshots', 'fetch_backoff'].map((table) => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId)),
		// the worker's "nothing to price" memory is void now
		db.prepare('UPDATE users SET work_scan_after = NULL, work_p2_after = NULL, work_p3_after = 0 WHERE id = ?').bind(userId)
	];
}

/** Drops the step lock (logout: the step this session had in flight will never be applied, so nobody should wait 30 s for it). */
export async function releaseSyncLock(db: D1Database, userId: number): Promise<void> {
	await db.prepare('UPDATE sync_state SET locked_at = NULL WHERE user_id = ?').bind(userId).run();
}
