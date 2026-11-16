import { env } from 'cloudflare:workers';
import { getShell } from '../lib/server/db/library';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, depends }) => {
	depends('app:shell'); // the badge reveal re-runs only this load once the reveal is recorded as seen
	const user = locals.user;
	if (!user) return { user: null, counts: { collection: 0, wants: 0 }, lastSyncAt: null, reconnectNeeded: false, badge: { badge: null, seenGenre: null } };
	// One statement: two index-only counts over the user's own rows and the last sync time.
	return { user, ...(await getShell(env.DB, user.id)) };
};
