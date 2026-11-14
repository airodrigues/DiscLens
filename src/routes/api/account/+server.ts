import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { deleteUser } from '../../../lib/server/db/users';
import { destroySession } from '../../../lib/server/session';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = async ({ locals, cookies }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	await destroySession(env.DB, cookies);
	await deleteUser(env.DB, locals.user.id);
	return new Response(null, { status: 204 });
};
