import type { ReleaseWithStatus } from './types';

/**
 * Song-search pages list every pressing; the screen shows one row per master. Returns `shown` plus the incoming rows
 * whose master is null (never folded) or not shown yet (first wins, order kept). Same array back when nothing is added.
 */
export function foldByMaster(shown: ReleaseWithStatus[], incoming: ReleaseWithStatus[]): ReleaseWithStatus[] {
	const seen = new Set<number>();
	const ids = new Set<number>();
	for (const r of shown) {
		ids.add(r.id);
		if (r.masterId !== null) seen.add(r.masterId);
	}
	const added: ReleaseWithStatus[] = [];
	for (const r of incoming) {
		// The same release can repeat across pages (the ranking shifts between calls), master or not.
		if (ids.has(r.id)) continue;
		ids.add(r.id);
		if (r.masterId !== null) {
			if (seen.has(r.masterId)) continue;
			seen.add(r.masterId);
		}
		added.push(r);
	}
	return added.length ? [...shown, ...added] : shown;
}
