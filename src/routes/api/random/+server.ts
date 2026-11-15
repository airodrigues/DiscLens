import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { getRandomItem } from '../../../lib/server/db/library';
import { apiUser } from '../../../lib/server/require-user';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	return json(await getRandomItem(env.DB, user.id));
};
