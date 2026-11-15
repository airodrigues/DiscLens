import { env } from 'cloudflare:workers';
import { dealsView } from '../../../lib/deals';
import { loadDeals } from '../../../lib/server/deals';
import { requireUser } from '../../../lib/server/require-user';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals);
	const today = new Date().toISOString().slice(0, 10);
	const { wantCount, deals, dealCount, enoughHistory, collectingWants } = await loadDeals(env.DB, user, today);
	const view = dealsView(dealCount, enoughHistory, wantCount);
	// Without deals and without enough history there is nothing to compare against: wantlist, cheapest first.
	const byPrice = [...collectingWants].sort(
		(a, b) => (a.lowestPrice ?? Infinity) - (b.lowestPrice ?? Infinity) || a.title.localeCompare(b.title)
	);
	return { view, deals, wantCount, wants: view === 'collecting' ? byPrice : [], currency: user.currency };
};
