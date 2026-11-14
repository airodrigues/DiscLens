import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { getLibrary } from '../../../lib/server/dig';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	return json(await getLibrary(env.DB, locals.user.id));
};
