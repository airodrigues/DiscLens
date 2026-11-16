import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { searchLibraryTracks } from '../../../../lib/server/db/tracks';
import { noStore } from '../../../../lib/server/post-guard';
import { apiUser } from '../../../../lib/server/require-user';
import { normalizeText } from '../../../../lib/text';
import type { RequestHandler } from './$types';

// The user's own releases with a stored track title matching `q` (D1 only; Discogs is never called here).
export const GET: RequestHandler = async ({ locals, url }) => {
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const q = (url.searchParams.get('q') ?? '').trim();
	if (q.length < 2 || q.length > 100 || normalizeText(q).length < 2) return json({ error: 'invalid' }, { status: 400, ...noStore });
	return json(await searchLibraryTracks(env.DB, user.id, q), noStore);
};
