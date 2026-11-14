import type { ReleaseSummary } from './types';

export interface Bucket {
	label: string;
	count: number;
}

export interface Breakdown {
	buckets: Bucket[];
	/** Items that have no value for the dimension (no year, no genre, no country). */
	unknown: number;
}

/** Counts sorted by count descending, ties broken alphabetically. */
function sortByCount(counts: Map<string, number>): Bucket[] {
	return [...counts]
		.map(([label, count]) => ({ label, count }))
		.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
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
