import { env } from 'cloudflare:workers';
import {
	getAllCollection,
	getCollectionValue,
	getRandomItem,
	getWants
} from '../../../lib/server/db/library';
import { byCountry, byDecade, byFormat, byGenre } from '#lib/stats.js';
import type { Deal } from '#lib/types.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user!;
	const db = env.DB;
	const [items, value, wants, pick] = await Promise.all([
		getAllCollection(db, user.id),
		getCollectionValue(db, user.id),
		getWants(db, user.id, user.currency),
		getRandomItem(db, user.id)
	]);
	const countries = byCountry(items);
	return {
		total: items.length,
		value,
		wantCount: wants.length,
		decades: byDecade(items),
		genres: byGenre(items),
		countries,
		// Pressing-country data is only meaningful once most items have a country.
		countriesCollecting: countries.unknown > items.length / 2,
		formats: byFormat(items),
		deals: [] as Deal[], // wired to findDeals in the deals task
		pick,
		currency: user.currency
	};
};
