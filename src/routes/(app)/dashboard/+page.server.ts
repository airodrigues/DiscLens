import { env } from 'cloudflare:workers';
import { loadDashboard } from '../../../lib/server/dashboard';
import { requireUser } from '../../../lib/server/require-user';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const today = new Date().toISOString().slice(0, 10);
	return loadDashboard(env.DB, requireUser(locals), today);
};
