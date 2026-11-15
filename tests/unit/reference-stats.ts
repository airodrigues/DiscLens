// Reference (oracle) aggregations over a whole collection in JS, kept verbatim from before the SQL GROUP BY queries
// replaced them. Used only by the tests to prove the SQL path gives the same buckets.
import type { CollectionItem, ReleaseSummary } from '../../src/lib/types';
import { getCollection, PAGE_SIZE } from '../../src/lib/server/db/library';
import type { Breakdown, Bucket } from '../../src/lib/stats';

/** Counts sorted by count descending, ties broken alphabetically. */
function sortByCount(counts: Map<string, number>): Bucket[] {
	return [...counts]
		.map(([label, count]) => ({ label, count }))
		.sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}

export function byDecade(items: ReleaseSummary[]): Breakdown {
	const counts = new Map<number, number>();
	let unknown = 0;
	for (const { year } of items) {
		if (!year) {
			unknown++;
			continue;
		}
		const decade = Math.floor(year / 10) * 10;
		counts.set(decade, (counts.get(decade) ?? 0) + 1);
	}
	if (counts.size === 0) return { buckets: [], unknown };

	const decades = [...counts.keys()];
	const first = Math.min(...decades);
	const last = Math.max(...decades);
	const buckets: Bucket[] = [];
	for (let decade = first; decade <= last; decade += 10) {
		buckets.push({ label: `${decade}s`, count: counts.get(decade) ?? 0 });
	}
	return { buckets, unknown };
}

export function byGenre(items: ReleaseSummary[], top = 6): Breakdown {
	const counts = new Map<string, number>();
	let unknown = 0;
	for (const { genres } of items) {
		if (genres.length === 0) {
			unknown++;
			continue;
		}
		for (const genre of new Set(genres)) {
			counts.set(genre, (counts.get(genre) ?? 0) + 1);
		}
	}
	return { buckets: sortByCount(counts).slice(0, top), unknown };
}

export function byCountry(items: ReleaseSummary[], top = 5): Breakdown {
	const counts = new Map<string, number>();
	let unknown = 0;
	for (const { country } of items) {
		if (!country) {
			unknown++;
			continue;
		}
		counts.set(country, (counts.get(country) ?? 0) + 1);
	}
	return { buckets: sortByCount(counts).slice(0, top), unknown };
}

export function byFormat(items: ReleaseSummary[]): Array<Bucket & { share: number }> {
	if (items.length === 0) return [];
	const counts = new Map<string, number>();
	for (const { format } of items) {
		counts.set(format, (counts.get(format) ?? 0) + 1);
	}
	return sortByCount(counts).map((bucket) => ({
		...bucket,
		share: bucket.count / items.length
	}));
}

/** The old whole-collection loader (every page of it), only to feed the reference aggregations above. */
export async function getAllCollection(db: D1Database, userId: number): Promise<CollectionItem[]> {
	const out: CollectionItem[] = [];
	for (let page = 1; ; page++) {
		const { items, total } = await getCollection(db, userId, { page });
		out.push(...items);
		if (page * PAGE_SIZE >= total) return out;
	}
}
