// Reference (oracle) badge: the same rules as badgeUpdateStatement, written over the whole collection in JS.
import type { BadgeState, CollectionItem } from '../../src/lib/types';
import { getAllCollection } from './reference-stats';

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function ranked(counts: Map<string, number>): Array<[string, number]> {
	return [...counts].sort(([a, x], [b, y]) => y - x || byCode(a, b));
}

/** Dominant genre, its share and top-3 styles; `badge: null` below the minimum of 10 items with a genre. */
export function referenceBadge(items: CollectionItem[], min = 10): Pick<BadgeState, 'badge'> {
	const genreCounts = new Map<string, number>();
	let withGenre = 0;
	for (const item of items) {
		if (item.genres.length > 0) withGenre++;
		for (const g of new Set(item.genres)) genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
	}
	if (withGenre < min) return { badge: null };
	const [genre, count] = ranked(genreCounts)[0];
	const styleCounts = new Map<string, number>();
	for (const item of items) {
		if (!item.genres.includes(genre)) continue;
		for (const s of new Set(item.styles)) styleCounts.set(s, (styleCounts.get(s) ?? 0) + 1);
	}
	return {
		badge: {
			genre,
			count,
			total: items.length,
			percent: Math.round((count / items.length) * 100),
			styles: ranked(styleCounts)
				.slice(0, 3)
				.map(([s]) => s)
		}
	};
}

export async function referenceBadgeFor(db: D1Database, userId: number) {
	return referenceBadge(await getAllCollection(db, userId));
}
