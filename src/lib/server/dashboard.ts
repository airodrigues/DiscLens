import { placeCountries } from '../countries';
import mapIds from '../geo/map-ids.json';
import { decadeBreakdown, decadeStacks, formatShares, genreSlot, monthSeries, topBreakdown } from '../stats';
import type { User } from '../types';
import { badgeUpdateStatement, BADGE_COLUMNS, readBadge, type BadgeRow } from './db/badge';
import { getDashboardFacets } from './db/facets';
import { getRandomItem } from './db/library';
import { loadDeals } from './deals';

const DEALS_PREVIEW = 4;
const DRAWABLE = new Set<string>(mapIds);

/**
 * Everything the dashboard shows. The collection is never loaded: the counts come from GROUP BY queries (one D1 round
 * trip, with the collection value), the deals from one aggregate (see loadDeals) and the pick from a single-row query.
 */
export async function loadDashboard(db: D1Database, user: Pick<User, 'id' | 'currency'>, today: string) {
	const [facets, dealInfo, pick] = await Promise.all([
		getDashboardFacets(db, user.id, today),
		loadDeals(db, user, today, DEALS_PREVIEW),
		getRandomItem(db, user.id)
	]);
	// Users whose badge was never computed (accounts from before the feature) get it once, here, but only after a
	// completed sync: during a first sync the collection is still partial.
	let badgeRow = facets.badge;
	if (badgeRow && badgeRow.badge_at === null && badgeRow.last_sync_at !== null && facets.total > 0) {
		const [, fresh] = await db.batch([
			badgeUpdateStatement(db, user.id),
			db.prepare(`SELECT ${BADGE_COLUMNS}, badge_at FROM users WHERE id = ?`).bind(user.id)
		]);
		badgeRow = (fresh.results[0] as unknown as typeof badgeRow) ?? badgeRow;
	}
	// Total per decade, summed from the decade x genre rows (they arrive ordered by decade).
	const perDecade: Array<{ decade: number; n: number }> = [];
	for (const r of facets.decadeGenres) {
		const last = perDecade.at(-1);
		if (last && last.decade === r.decade) last.n += r.n;
		else perDecade.push({ decade: r.decade, n: r.n });
	}
	const genres = topBreakdown(facets.genres, facets.unknownGenre);
	const genreSlots = genres.buckets.map((b) => b.label);
	const months = monthSeries(facets.months, today);
	const countries = topBreakdown(facets.countries, facets.unknownCountry);
	return {
		total: facets.total,
		value: facets.value,
		wantCount: dealInfo.wantCount,
		decades: decadeBreakdown(perDecade, facets.unknownYear),
		genres,
		genreSlots,
		decadeStacks: decadeStacks(facets.decadeGenres, genreSlots),
		styles: facets.styles.map((s) => ({ label: s.label, count: s.n, genre: s.genre, slot: genreSlot(s.genre, genreSlots) })),
		months,
		added12: months.slice(-12).reduce((n, m) => n + m.count, 0),
		artists: topBreakdown(facets.artists, 0).buckets,
		labels: topBreakdown(facets.labels, 0).buckets,
		countriesUnknown: countries.unknown,
		countryMap: placeCountries(countries.buckets, DRAWABLE),
		// Pressing-country data is only meaningful once most items have a country.
		countriesCollecting: countries.unknown > facets.total / 2,
		formats: formatShares(facets.formats, facets.total),
		dealCount: dealInfo.dealCount,
		deals: dealInfo.deals,
		dealsCollecting: !dealInfo.enoughHistory,
		pick,
		currency: user.currency,
		badge: badgeRow ? readBadge(badgeRow) : { badge: null, seenGenre: null }
	};
}
