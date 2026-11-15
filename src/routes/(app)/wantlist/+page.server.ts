import { env } from 'cloudflare:workers';
import { getWants } from '../../../lib/server/db/library';
import { requireUser } from '../../../lib/server/require-user';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals);
	return { wants: await getWants(env.DB, user.id, user.currency), currency: user.currency };
};
