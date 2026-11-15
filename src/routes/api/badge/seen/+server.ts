import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { isSameOrigin } from '../../../../lib/server/origin';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

/** Records that the user saw the reveal of the current badge genre (so no other device replays it); only if it is still the badge genre. */
export const POST: RequestHandler = async ({ locals, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	let genre: unknown;
	try {
		genre = ((await request.json()) as { genre?: unknown } | null)?.genre;
	} catch {
		genre = undefined;
	}
	if (typeof genre !== 'string' || genre === '' || genre.length > 100) return json({ error: 'bad_request' }, { status: 400 });
	// Only the genre that was shown: if the badge changed meanwhile, the new genre stays unseen.
	await env.DB.prepare('UPDATE users SET badge_seen_genre = ?1 WHERE id = ?2 AND badge_genre = ?1').bind(genre, user.id).run();
	return new Response(null, { status: 204 });
};
