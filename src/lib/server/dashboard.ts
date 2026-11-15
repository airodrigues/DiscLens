import { decadeBreakdown, formatShares, topBreakdown } from '../stats';
import type { User } from '../types';
import { getDashboardFacets } from './db/facets';
import { getRandomItem } from './db/library';
import { loadDeals } from './deals';

const DEALS_PREVIEW = 4;

/**
 * Everything the dashboard shows. The collection is never loaded: the counts come from GROUP BY queries (one D1 round
 * trip, with the collection value), the deals from one aggregate (see loadDeals) and the pick from a single-row query.
 */
export async function loadDashboard(db: D1Database, user: Pick<User, 'id' | 'currency'>, today: string) {
	const [facets, dealInfo, pick] = await Promise.all([
		getDashboardFacets(db, user.id),
		loadDeals(db, user, today, DEALS_PREVIEW),
		getRandomItem(db, user.id)
	]);
	const countries = topBreakdown(facets.countries, facets.unknownCountry);
	return {
		total: facets.total,
		value: facets.value,
		wantCount: dealInfo.wantCount,
		decades: decadeBreakdown(facets.decades, facets.unknownYear),
		genres: topBreakdown(facets.genres, facets.unknownGenre),
		countries,
		// Pressing-country data is only meaningful once most items have a country.
		countriesCollecting: countries.unknown > facets.total / 2,
		formats: formatShares(facets.formats, facets.total),
		dealCount: dealInfo.dealCount,
		deals: dealInfo.deals,
		dealsCollecting: !dealInfo.enoughHistory,
		pick,
		currency: user.currency
	};
}
