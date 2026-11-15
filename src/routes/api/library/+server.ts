import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { getLibrary } from '../../../lib/server/dig';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	// The id travels with the data so the client labels its offline copy from the answer, never from a stale page.
	return json({ userId: locals.user.id, entries: await getLibrary(env.DB, locals.user.id) });
};
