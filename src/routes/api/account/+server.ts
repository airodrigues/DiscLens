import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { deleteUser } from '../../../lib/server/db/users';
import { destroySession } from '../../../lib/server/session';
import { isSameOrigin } from '../../../lib/server/origin';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = async ({ locals, cookies, request, url }) => {
	// Cookies are SameSite=Lax, but a destructive call also has to come from our own origin.
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	await destroySession(env.DB, cookies);
	await deleteUser(env.DB, locals.user.id);
	return new Response(null, { status: 204 });
};
