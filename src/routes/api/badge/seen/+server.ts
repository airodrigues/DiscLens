import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { isSameOrigin } from '../../../../lib/server/origin';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

/** Records that the user saw the reveal of the current badge genre (so no other device replays it). */
export const POST: RequestHandler = async ({ locals, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	await env.DB.prepare('UPDATE users SET badge_seen_genre = badge_genre WHERE id = ?').bind(user.id).run();
	return new Response(null, { status: 204 });
};
