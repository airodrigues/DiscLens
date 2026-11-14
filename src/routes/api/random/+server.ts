import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { getRandomItem } from '../../../lib/server/db/library';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	return json(await getRandomItem(env.DB, locals.user.id));
};
