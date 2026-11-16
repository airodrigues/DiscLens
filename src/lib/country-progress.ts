// Merges the pressing countries the browser worker has just fetched into the dashboard's counts, so the map can fill
// live without reading the server again. Pure: the page passes the loaded numbers and the events published since.
import type { Bucket } from './stats';

/** One enriched release: its Discogs country (null when Discogs reports none) and how many collection instances it covers. */
export interface CountryEvent {
	releaseId: number;
	country: string | null;
	copies: number;
}

export interface CountryState {
	/** Discogs country name -> collection instances (the unit of `total`, like the server's counts). */
	rows: Bucket[];
	/** Instances without a country. */
	unknown: number;
	/** Instances the worker has not looked up yet. */
	pending: number;
}

/** Applies the events to the loaded state. Each release counts once, however many events name it. */
export function mergeCountryEvents(base: CountryState, events: readonly CountryEvent[]): CountryState {
	const counts = new Map(base.rows.map((r) => [r.label, r.count]));
	let { unknown, pending } = base;
	const seen = new Set<number>();
	for (const e of events) {
		if (seen.has(e.releaseId) || !(e.copies > 0)) continue;
		seen.add(e.releaseId);
		pending = Math.max(0, pending - e.copies);
		if (e.country) {
			counts.set(e.country, (counts.get(e.country) ?? 0) + e.copies);
			unknown = Math.max(0, unknown - e.copies);
		}
	}
	const rows = [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1));
	return { rows, unknown, pending };
}
