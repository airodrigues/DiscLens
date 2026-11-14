import type { PageServerLoad } from './$types';

// The user and lastSyncAt come from the root layout; only the page's own needs are read here.
export const load: PageServerLoad = async ({ parent }) => {
	const { lastSyncAt } = await parent();
	return { lastSyncAt };
};
