export interface Bucket {
	label: string;
	count: number;
}

export interface Breakdown {
	buckets: Bucket[];
	/** Items that have no value for the dimension (no year, no genre, no country). */
	unknown: number;
}

/** A label with its count, as SQL returns it (sorted by count descending, ties by label). */
export interface CountRow {
	label: string;
	n: number;
}

/**
 * Whole-number percentage labels for shares that add up to 1: rounded by the largest-remainder method so the shown
 * numbers add up to 100, and a non-zero share is never shown as "0%" ("<1%" instead).
 */
export function percentLabels(shares: number[]): string[] {
	const exact = shares.map((s) => Math.max(0, s) * 100);
	const whole = exact.map(Math.floor);
	let left = Math.round(exact.reduce((n, v) => n + v, 0)) - whole.reduce((n, v) => n + v, 0);
	const byRemainder = exact
		.map((v, i) => ({ i, rest: v - whole[i] }))
		.sort((a, b) => b.rest - a.rest || a.i - b.i);
	for (const { i } of byRemainder) {
		if (left <= 0) break;
		whole[i]++;
		left--;
	}
	return whole.map((n, i) => (n === 0 && exact[i] > 0 ? '<1%' : `${n}%`));
}

// The counting itself (GROUP BY, json_each) happens in SQL, see src/lib/server/db/facets.ts. What stays here is the
// shaping SQL cannot do: filling the empty decades between the first and the last, and the share of each format.

/** Decades chronologically from the first to the last, empty ones included; `unknown` counts items without a year. */
export function decadeBreakdown(rows: Array<{ decade: number; n: number }>, unknown: number): Breakdown {
	if (rows.length === 0) return { buckets: [], unknown };
	const counts = new Map(rows.map((r) => [r.decade, r.n]));
	const first = Math.min(...counts.keys());
	const last = Math.max(...counts.keys());
	const buckets: Bucket[] = [];
	for (let decade = first; decade <= last; decade += 10) {
		buckets.push({ label: `${decade}s`, count: counts.get(decade) ?? 0 });
	}
	return { buckets, unknown };
}

/** Buckets from rows already counted and sorted (count descending, ties by label) by SQL. */
export function topBreakdown(rows: CountRow[], unknown: number): Breakdown {
	return { buckets: rows.map((r) => ({ label: r.label, count: r.n })), unknown };
}

/** Format buckets with their share of `total` items, from rows already sorted by SQL. */
export function formatShares(rows: CountRow[], total: number): Array<Bucket & { share: number }> {
	if (total === 0) return [];
	return rows.map((r) => ({ label: r.label, count: r.n, share: r.n / total }));
}
