import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { deleteUser } from '../../../lib/server/db/users';
import { destroySession } from '../../../lib/server/session';
import { isSameOrigin } from '../../../lib/server/origin';
import { apiUser } from '../../../lib/server/require-user';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = async ({ locals, cookies, request, url }) => {
	// Cookies are SameSite=Lax, but a destructive call also has to come from our own origin.
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	await destroySession(env.DB, cookies);
	await deleteUser(env.DB, user.id);
	return new Response(null, { status: 204 });
};
