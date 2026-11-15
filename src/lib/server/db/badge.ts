// The collection genre badge, computed with one UPDATE over the user's rows (nothing is loaded into the Worker).
// Relative imports only.
import type { BadgeState } from '../../types';
import { GENRES, STYLES } from './facets';

/** Minimum number of collection items with a genre for a badge to exist. */
export const BADGE_MIN = 10;

/** Columns of `users` that hold the badge. */
export interface BadgeRow {
	badge_genre: string | null;
	badge_count: number | null;
	badge_total: number | null;
	badge_styles: string | null;
	badge_seen_genre: string | null;
}

/** The column list to select next to a `users` row so readBadge can be called on it. */
export const BADGE_COLUMNS = 'badge_genre, badge_count, badge_total, badge_styles, badge_seen_genre';

/**
 * One statement that recomputes every badge column of the user. Dominant genre: highest per-item count (a genre counts
 * once per item), ties by plain code-unit label order. Below BADGE_MIN items with a genre everything, including the
 * "seen" genre, is cleared. `guardSql` (positional `?` placeholders, bound after the user id) is appended to the WHERE.
 */
export function badgeUpdateStatement(
	db: D1Database,
	userId: number,
	guardSql?: { sql: string; binds: unknown[] }
): D1PreparedStatement {
	const sql = `WITH gc AS (
			SELECT g.value AS label, COUNT(DISTINCT ci.instance_id) AS n
			FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id, json_each(${GENRES}) g
			WHERE ci.user_id = ?1 AND g.type = 'text' GROUP BY g.value),
		top AS (SELECT label, n FROM gc ORDER BY n DESC, label LIMIT 1),
		withGenre AS (
			SELECT COUNT(*) AS n FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id
			WHERE ci.user_id = ?1 AND EXISTS (SELECT 1 FROM json_each(${GENRES}) g WHERE g.type = 'text')),
		sc AS (
			SELECT s.value AS label, COUNT(DISTINCT ci.instance_id) AS n
			FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id, json_each(${STYLES}) s
			WHERE ci.user_id = ?1 AND s.type = 'text'
			  AND EXISTS (SELECT 1 FROM json_each(${GENRES}) g WHERE g.type = 'text' AND g.value = (SELECT label FROM top))
			GROUP BY s.value ORDER BY n DESC, s.value LIMIT 3)
		UPDATE users SET
			badge_genre = CASE WHEN (SELECT n FROM withGenre) >= ${BADGE_MIN} THEN (SELECT label FROM top) END,
			badge_count = CASE WHEN (SELECT n FROM withGenre) >= ${BADGE_MIN} THEN (SELECT n FROM top) END,
			badge_total = CASE WHEN (SELECT n FROM withGenre) >= ${BADGE_MIN} THEN (SELECT COUNT(*) FROM collection_items WHERE user_id = ?1) END,
			-- The style order (count desc, label) relies on json_group_array aggregating in the row order of the ORDERED
			-- subquery below; SQLite does that in practice, and badge.test.ts checks the resulting order.
			badge_styles = CASE WHEN (SELECT n FROM withGenre) >= ${BADGE_MIN}
				THEN (SELECT json_group_array(label) FROM (SELECT label FROM sc ORDER BY n DESC, label)) END,
			badge_seen_genre = CASE WHEN (SELECT n FROM withGenre) >= ${BADGE_MIN} THEN badge_seen_genre END,
			badge_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
		WHERE id = ?1${guardSql ? ` AND ${guardSql.sql}` : ''}`;
	return db.prepare(sql).bind(userId, ...(guardSql?.binds ?? []));
}

/** A `users` row as read by the pages: the badge columns, when the badge was computed (null = never) and the last sync. */
export type BadgeStateRow = BadgeRow & { badge_at: string | null; last_sync_at: string | null };

/**
 * Users whose badge was never computed (accounts from before the feature) get it once, lazily, from whatever page they
 * open first, but only after a completed sync (during a first sync the collection is still partial) and with items in
 * the collection. `badgeUpdateStatement` always writes badge_at, so this runs at most once per user. Returns the row to
 * read the badge from: the given one, or the fresh one after the single 2-statement batch.
 */
export async function ensureBadge<R extends BadgeStateRow>(db: D1Database, userId: number, row: R, collectionCount: number): Promise<R> {
	if (row.badge_at !== null || row.last_sync_at === null || collectionCount <= 0) return row;
	const [, fresh] = await db.batch([
		badgeUpdateStatement(db, userId),
		db.prepare(`SELECT ${BADGE_COLUMNS}, badge_at FROM users WHERE id = ?`).bind(userId)
	]);
	return { ...row, ...((fresh.results[0] as Partial<R> | undefined) ?? {}) };
}

/** The badge of a `users` row; `badge: null` when none is computed (or below the minimum). */
export function readBadge(row: BadgeRow): BadgeState {
	const { badge_genre: genre, badge_count: count, badge_total: total } = row;
	if (genre === null || count === null || total === null || total <= 0) return { badge: null, seenGenre: row.badge_seen_genre };
	let styles: string[] = [];
	try {
		const parsed: unknown = row.badge_styles === null ? [] : JSON.parse(row.badge_styles);
		if (Array.isArray(parsed)) styles = parsed.filter((s): s is string => typeof s === 'string').slice(0, 3);
	} catch {
		styles = [];
	}
	return { badge: { genre, count, total, percent: Math.round((count / total) * 100), styles }, seenGenre: row.badge_seen_genre };
}
