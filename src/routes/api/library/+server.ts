import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { getLibrary } from '../../../lib/server/dig';
import { apiUser } from '../../../lib/server/require-user';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	// The id travels with the data so the client labels its offline copy from the answer, never from a stale page.
	return json({ userId: user.id, entries: await getLibrary(env.DB, user.id) });
};
