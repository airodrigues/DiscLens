import { env } from 'cloudflare:workers';
import { loadDeals } from '../../../lib/server/deals';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user!;
	const today = new Date().toISOString().slice(0, 10);
	const { wants, deals, enoughHistory } = await loadDeals(env.DB, user, today);
	// Without enough history there is nothing to compare against: show the wantlist, cheapest first.
	const byPrice = [...wants].sort(
		(a, b) => (a.lowestPrice ?? Infinity) - (b.lowestPrice ?? Infinity) || a.title.localeCompare(b.title)
	);
	return {
		deals,
		enoughHistory,
		wantCount: wants.length,
		wants: enoughHistory ? [] : byPrice,
		currency: user.currency
	};
};
