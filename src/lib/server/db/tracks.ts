import type { ReleaseWithStatus, TrackLibraryAnswer } from '../../types';
import { normalizeText } from '../../text';
import { RELEASE_COLS, toRelease, type ReleaseRow } from './library';

const HELD = `(EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = ?1 AND c.release_id = r.id)
	OR EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ?1 AND w.release_id = r.id))`;

/**
 * The user's held releases (collection or wantlist, one per release) with a stored track title containing the term as a
 * phrase. `instr` on the normalized term, so `%`, `_` and quotes are literal. `read` of `total` held releases have their
 * tracks stored; a release in an active backoff is not counted as pending (the worker skips it). At most 50 results
 * (`more` says there are others). The count walks `releases` of the user without the HELD check: a sync's final sweep
 * deletes the rows neither the collection nor the wantlist references, and nothing else inserts into `releases`.
 */
export async function searchLibraryTracks(db: D1Database, userId: number, term: string, now: Date = new Date()): Promise<TrackLibraryAnswer> {
	const needle = normalizeText(term);
	// Defensive: the route already refuses these; an empty needle would match every release.
	if (needle.length < 2) return { results: [], more: false, read: 0, total: 0 };
	const [found, counts] = await db.batch([
		db
			.prepare(
				`SELECT ${RELEASE_COLS},
					CASE WHEN EXISTS (SELECT 1 FROM collection_items c WHERE c.user_id = ?1 AND c.release_id = r.id) THEN 'have' ELSE 'want' END AS status
				 FROM releases r
				 WHERE r.user_id = ?1 AND ${HELD} AND instr(r.tracks_text, ?2) > 0
				 ORDER BY r.artist COLLATE NOCASE, r.title COLLATE NOCASE, r.id
				 LIMIT 51`
			)
			.bind(userId, needle),
		db
			.prepare(
				`SELECT COUNT(*) AS total,
					COALESCE(SUM(CASE WHEN r.tracks_at IS NULL
						AND NOT EXISTS (SELECT 1 FROM fetch_backoff b WHERE b.user_id = ?1 AND b.release_id = r.id AND b.retry_after > ?2) THEN 1 ELSE 0 END), 0) AS pending
				 FROM releases r WHERE r.user_id = ?1`
			)
			.bind(userId, now.toISOString())
	]);
	const c = counts.results[0] as { total: number; pending: number };
	const rows = found.results as Array<ReleaseRow & { status: 'have' | 'want' }>;
	return {
		results: rows.slice(0, 50).map((r): ReleaseWithStatus => ({ ...toRelease(r), status: r.status })),
		more: rows.length > 50,
		read: c.total - c.pending,
		total: c.total
	};
}
