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

export function byCountry(items: ReleaseSummary[], top = Infinity): Breakdown {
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

// --- Dashboard v2 oracles (decade x genre, styles, months, artists, labels), same semantics as the SQL in facets.ts ---

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const primaryGenre = (item: ReleaseSummary): string | null => item.genres[0] ?? null;
const slotOf = (genre: string | null, slots: string[]) => (genre === null ? 0 : slots.indexOf(genre) + 1);

export function byDecadeGenre(items: ReleaseSummary[], slots: string[]) {
	const perDecade = new Map<number, Map<number, number>>();
	for (const item of items) {
		if (!item.year) continue;
		const decade = Math.floor(item.year / 10) * 10;
		const slot = slotOf(primaryGenre(item), slots);
		const m = perDecade.get(decade) ?? new Map<number, number>();
		m.set(slot, (m.get(slot) ?? 0) + 1);
		perDecade.set(decade, m);
	}
	if (perDecade.size === 0) return [];
	const decades = [...perDecade.keys()];
	const out = [];
	for (let d = Math.min(...decades); d <= Math.max(...decades); d += 10) {
		const m = perDecade.get(d) ?? new Map<number, number>();
		const segments = [1, 2, 3, 4, 5, 6, 0]
			.filter((slot) => (m.get(slot) ?? 0) > 0)
			.map((slot) => ({ label: slot === 0 ? null : slots[slot - 1], slot, count: m.get(slot)! }));
		out.push({ label: `${d}s`, count: segments.reduce((n, s) => n + s.count, 0), segments });
	}
	return out;
}

export function byStyle(items: ReleaseSummary[], top = 10) {
	const slots = byGenre(items).buckets.map((b) => b.label);
	const perStyle = new Map<string, Map<string | null, number>>();
	for (const item of items) {
		for (const style of new Set(item.styles)) {
			const m = perStyle.get(style) ?? new Map<string | null, number>();
			const g = primaryGenre(item);
			m.set(g, (m.get(g) ?? 0) + 1);
			perStyle.set(style, m);
		}
	}
	return [...perStyle]
		.map(([label, m]) => {
			const entries = [...m].sort(([ga, a], [gb, b]) => b - a || (ga === null ? 1 : gb === null ? -1 : byCode(ga, gb)));
			const genre = entries[0][0];
			return { label, count: entries.reduce((n, [, c]) => n + c, 0), genre, slot: slotOf(genre, slots) };
		})
		.sort((a, b) => b.count - a.count || byCode(a.label, b.label))
		.slice(0, top);
}

export function byMonth(items: CollectionItem[], today: string, length = 24) {
	const counts = new Map<string, number>();
	for (const { dateAdded } of items) counts.set(dateAdded.slice(0, 7), (counts.get(dateAdded.slice(0, 7)) ?? 0) + 1);
	const out = [];
	const now = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 1));
	for (let i = length - 1; i >= 0; i--) {
		const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
		const month = d.toISOString().slice(0, 7);
		out.push({ month, count: counts.get(month) ?? 0 });
	}
	return out;
}

export function byArtist(items: ReleaseSummary[], top = 6): Bucket[] {
	const counts = new Map<string, number>();
	for (const { artist } of items) if (artist) counts.set(artist, (counts.get(artist) ?? 0) + 1);
	return sortByCount(counts).slice(0, top);
}

export function byLabel(items: ReleaseSummary[], top = 6): Bucket[] {
	const counts = new Map<string, number>();
	for (const { label } of items) if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
	return sortByCount(counts).slice(0, top);
}
