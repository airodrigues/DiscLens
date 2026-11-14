import { env } from 'cloudflare:workers';
import { getWants } from '../../../lib/server/db/library';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user!;
	return { wants: await getWants(env.DB, user.id, user.currency), currency: user.currency };
};
