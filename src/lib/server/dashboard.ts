import { placeCountries } from '../countries';
import mapIds from '../geo/map-ids.json';
import { decadeBreakdown, decadeStacks, formatShares, genreSlot, monthSeries, topBreakdown } from '../stats';
import type { User } from '../types';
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
	// Taken before the read: a batch the browser worker stored at or after this instant may not be in the counts below.
	const readAt = new Date();
	const [facets, dealInfo, pick] = await Promise.all([
		getDashboardFacets(db, user.id, today, undefined, readAt),
		loadDeals(db, user, today, DEALS_PREVIEW),
		getRandomItem(db, user.id)
	]);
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
		// The raw Discogs country rows: the page merges the worker's live answers into them (src/lib/country-progress.ts).
		countryRows: countries.buckets,
		// Items whose country the worker has not looked up yet; the progress line shows (total - pending) of total.
		countriesPending: facets.pendingCountry,
		// Server time (ms) of that read: live country answers the worker stored before it are already counted.
		countriesAt: readAt.getTime(),
		formats: formatShares(facets.formats, facets.total),
		dealCount: dealInfo.dealCount,
		deals: dealInfo.deals,
		dealsCollecting: !dealInfo.enoughHistory,
		pick,
		currency: user.currency
	};
}
