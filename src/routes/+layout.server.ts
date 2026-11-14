import { env } from 'cloudflare:workers';
import { getCounts } from '../lib/server/db/library';
import { getLastSyncAt } from '../lib/server/db/users';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	const user = locals.user;
	if (!user) return { user: null, counts: { collection: 0, wants: 0 }, lastSyncAt: null };
	const db = env.DB;
	const [counts, lastSyncAt] = await Promise.all([getCounts(db, user.id), getLastSyncAt(db, user.id)]);
	return { user, counts, lastSyncAt };
};
