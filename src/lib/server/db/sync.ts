// D1 access for the resumable sync. Relative imports only (no $app/*, no cloudflare:workers).
import type { CollectionValue, ReleaseSummary } from '../../types';
import { normalizeText } from '../../text';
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
 * Takes the per-user step lock. A fresh sync starts when there is no row or the phase is `done`; a previous
 * error is cleared so the same page is retried. Returns null when another step holds a lock younger than
 * `staleBefore` (an ISO instant), which also covers two callers racing to create the row.
 */
export async function claimSyncStep(
	db: D1Database,
	userId: number,
	now: string,
	staleBefore: string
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
			   phase = CASE WHEN phase = 'done' THEN 'folders' ELSE phase END,
			   page = CASE WHEN phase = 'done' THEN 1 ELSE page END,
			   pages = CASE WHEN phase = 'done' THEN NULL ELSE pages END
			 WHERE user_id = ?2 AND (locked_at IS NULL OR locked_at < ?3)`
		)
		.bind(now, userId, staleBefore)
		.run();
	if (claimed.meta.changes === 0) return null;
	return getSyncState(db, userId);
}

/** Releases the lock and records the failure; phase and page stay so the next call retries the same step. */
export async function failSyncStep(db: D1Database, userId: number, code: string, now: string): Promise<void> {
	await db
		.prepare('UPDATE sync_state SET error = ?, updated_at = ?, locked_at = NULL WHERE user_id = ?')
		.bind(code, now, userId)
		.run();
}

function advance(db: D1Database, userId: number, next: Next, now: string) {
	return db
		.prepare(
			'UPDATE sync_state SET phase = ?, page = ?, pages = ?, error = NULL, updated_at = ?, locked_at = NULL WHERE user_id = ?'
		)
		.bind(next.phase, next.page, next.pages, now, userId);
}

export interface FolderInput {
	id: number;
	name: string;
	count: number;
}

/** Replaces the user's folders and moves on, in one batch. */
export async function commitFolders(
	db: D1Database,
	userId: number,
	folders: FolderInput[],
	next: Next,
	now: string
): Promise<void> {
	await db.batch([
		db.prepare('DELETE FROM folders WHERE user_id = ?').bind(userId),
		...folders.map((f) =>
			db
				.prepare('INSERT INTO folders (user_id, id, name, count) VALUES (?, ?, ?, ?)')
				.bind(userId, f.id, f.name, f.count)
		),
		advance(db, userId, next, now)
	]);
}

// country and enriched_at are not in basic_information: they are never written here, so a value
// filled in later (by the enrichment job) survives every re-sync.
function upsertRelease(db: D1Database, r: ReleaseSummary) {
	return db
		.prepare(
			`INSERT INTO releases (id, master_id, title, artist, year, format, format_text, genres, styles, label, thumb, search_text)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET master_id = excluded.master_id, title = excluded.title,
			   artist = excluded.artist, year = excluded.year, format = excluded.format,
			   format_text = excluded.format_text, genres = excluded.genres, styles = excluded.styles,
			   label = excluded.label, thumb = excluded.thumb, search_text = excluded.search_text`
		)
		.bind(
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
		);
}

export interface PageCommit {
	/** First page of the phase: mark the user's existing rows as not yet seen. */
	first: boolean;
	/** Last page of the phase: remove the rows still not seen. */
	last: boolean;
	next: Next;
}

export interface CollectionEntry {
	release: ReleaseSummary;
	instanceId: number;
	folderId: number;
	dateAdded: string;
}

/** Writes one collection page (one row per instance). An interrupted phase never deletes anything. */
export async function commitCollectionPage(
	db: D1Database,
	userId: number,
	entries: CollectionEntry[],
	c: PageCommit,
	now: string
): Promise<void> {
	await db.batch([
		...(c.first ? [db.prepare('UPDATE collection_items SET seen = 0 WHERE user_id = ?').bind(userId)] : []),
		...entries.flatMap((e) => [
			upsertRelease(db, e.release),
			db
				.prepare(
					`INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added, seen)
					 VALUES (?, ?, ?, ?, ?, 1)
					 ON CONFLICT(user_id, instance_id) DO UPDATE SET release_id = excluded.release_id,
					   folder_id = excluded.folder_id, date_added = excluded.date_added, seen = 1`
				)
				.bind(userId, e.instanceId, e.release.id, e.folderId, e.dateAdded)
		]),
		...(c.last ? [db.prepare('DELETE FROM collection_items WHERE user_id = ? AND seen = 0').bind(userId)] : []),
		advance(db, userId, c.next, now)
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
	now: string
): Promise<void> {
	await db.batch([
		...(c.first ? [db.prepare('UPDATE wants SET seen = 0 WHERE user_id = ?').bind(userId)] : []),
		...entries.flatMap((e) => [
			upsertRelease(db, e.release),
			db
				.prepare(
					`INSERT INTO wants (user_id, release_id, date_added, seen) VALUES (?, ?, ?, 1)
					 ON CONFLICT(user_id, release_id) DO UPDATE SET date_added = excluded.date_added, seen = 1`
				)
				.bind(userId, e.release.id, e.dateAdded)
		]),
		...(c.last ? [db.prepare('DELETE FROM wants WHERE user_id = ? AND seen = 0').bind(userId)] : []),
		advance(db, userId, c.next, now)
	]);
}

/** Stores the collection value, stamps users.last_sync_at and marks the sync done. */
export async function commitValue(db: D1Database, userId: number, v: CollectionValue, now: string): Promise<void> {
	await db.batch([
		db
			.prepare(
				`INSERT INTO collection_value (user_id, minimum, median, maximum, fetched_at) VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(user_id) DO UPDATE SET minimum = excluded.minimum, median = excluded.median,
				   maximum = excluded.maximum, fetched_at = excluded.fetched_at`
			)
			.bind(userId, v.minimum, v.median, v.maximum, now),
		db.prepare('UPDATE users SET last_sync_at = ? WHERE id = ?').bind(now, userId),
		advance(db, userId, { phase: 'done', page: 1, pages: null }, now)
	]);
}
