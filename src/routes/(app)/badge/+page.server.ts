import type { PageServerLoad } from './$types';

// The user and the badge come from the root layout (one shell statement); nothing else to read here.
export const load: PageServerLoad = async ({ parent }) => {
	const { badge } = await parent();
	return { badge: badge.badge };
};
