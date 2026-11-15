import { env } from 'cloudflare:workers';
import { getShell } from '../lib/server/db/library';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	const user = locals.user;
	if (!user) return { user: null, counts: { collection: 0, wants: 0 }, lastSyncAt: null, badge: { badge: null, seenGenre: null } };
	// One statement: two index-only counts over the user's own rows and the last sync time.
	return { user, ...(await getShell(env.DB, user.id)) };
};
