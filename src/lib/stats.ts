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

export interface DecadeSegment {
	label: string | null;
	slot: number;
	count: number;
}

export interface DecadeStack {
	label: string;
	count: number;
	segments: DecadeSegment[];
}

/** 1..slots.length for a genre in the top list (rank order), 0 ("Outros") for anything else. */
export function genreSlot(genre: string | null, slots: string[]): number {
	if (genre === null) return 0;
	const i = slots.indexOf(genre);
	return i < 0 ? 0 : i + 1;
}

/** Decades from first to last (empty ones included), each split by top-genre slot 1.. and then Outros (slot 0). */
export function decadeStacks(rows: Array<{ decade: number; genre: string | null; n: number }>, slots: string[]): DecadeStack[] {
	if (rows.length === 0) return [];
	const byDecade = new Map<number, Map<number, number>>();
	for (const r of rows) {
		const slot = genreSlot(r.genre, slots);
		const bySlot = byDecade.get(r.decade) ?? new Map<number, number>();
		bySlot.set(slot, (bySlot.get(slot) ?? 0) + r.n);
		byDecade.set(r.decade, bySlot);
	}
	const decades = [...byDecade.keys()];
	const first = Math.min(...decades);
	const last = Math.max(...decades);
	const out: DecadeStack[] = [];
	for (let decade = first; decade <= last; decade += 10) {
		const bySlot = byDecade.get(decade) ?? new Map<number, number>();
		const segments: DecadeSegment[] = [];
		for (const slot of [1, 2, 3, 4, 5, 6, 0]) {
			const count = bySlot.get(slot) ?? 0;
			if (count > 0) segments.push({ label: slot === 0 ? null : (slots[slot - 1] ?? null), slot, count });
		}
		out.push({ label: `${decade}s`, count: segments.reduce((n, s) => n + s.count, 0), segments });
	}
	return out;
}

function ym(total: number): string {
	return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** 'YYYY-MM-01' of the month `back` months before the month of `today` ('YYYY-MM-DD'). */
export function monthStart(today: string, back: number): string {
	return `${ym(Number(today.slice(0, 4)) * 12 + (Number(today.slice(5, 7)) - 1) - back)}-01`;
}

/** The last `length` months up to the month of `today`, oldest first, zero-filled. */
export function monthSeries(rows: Array<{ month: string; n: number }>, today: string, length = 24): Array<{ month: string; count: number }> {
	const counts = new Map(rows.map((r) => [r.month, r.n]));
	const end = Number(today.slice(0, 4)) * 12 + (Number(today.slice(5, 7)) - 1);
	const out: Array<{ month: string; count: number }> = [];
	for (let t = end - (length - 1); t <= end; t++) out.push({ month: ym(t), count: counts.get(ym(t)) ?? 0 });
	return out;
}
