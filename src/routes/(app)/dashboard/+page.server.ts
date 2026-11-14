import { env } from 'cloudflare:workers';
import {
	getAllCollection,
	getCollectionValue,
	getRandomItem
} from '../../../lib/server/db/library';
import { loadDeals } from '../../../lib/server/deals';
import { byCountry, byDecade, byFormat, byGenre } from '#lib/stats.js';
import type { PageServerLoad } from './$types';

const DEALS_PREVIEW = 4;

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user!;
	const db = env.DB;
	const today = new Date().toISOString().slice(0, 10);
	const [items, value, dealInfo, pick] = await Promise.all([
		getAllCollection(db, user.id),
		getCollectionValue(db, user.id),
		loadDeals(db, user, today),
		getRandomItem(db, user.id)
	]);
	const countries = byCountry(items);
	return {
		total: items.length,
		value,
		wantCount: dealInfo.wants.length,
		decades: byDecade(items),
		genres: byGenre(items),
		countries,
		// Pressing-country data is only meaningful once most items have a country.
		countriesCollecting: countries.unknown > items.length / 2,
		formats: byFormat(items),
		dealCount: dealInfo.deals.length,
		deals: dealInfo.deals.slice(0, DEALS_PREVIEW),
		dealsCollecting: !dealInfo.enoughHistory,
		pick,
		currency: user.currency
	};
};
