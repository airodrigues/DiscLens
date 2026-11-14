import { env } from 'cloudflare:workers';
import { dealsView } from '../../../lib/deals';
import { loadDeals } from '../../../lib/server/deals';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user!;
	const today = new Date().toISOString().slice(0, 10);
	const { wants, deals, enoughHistory } = await loadDeals(env.DB, user, today);
	const view = dealsView(deals.length, enoughHistory, wants.length);
	// Without deals and without enough history there is nothing to compare against: wantlist, cheapest first.
	const byPrice = [...wants].sort(
		(a, b) => (a.lowestPrice ?? Infinity) - (b.lowestPrice ?? Infinity) || a.title.localeCompare(b.title)
	);
	return {
		view,
		deals,
		wantCount: wants.length,
		wants: view === 'collecting' ? byPrice : [],
		currency: user.currency
	};
};
