import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { digErrorResponse, DigFailure, matchSearch } from '../../../../lib/server/dig';
import { cappedBody, MATCH_MAX_BYTES, noStore } from '../../../../lib/server/post-guard';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

// Takes the `/database/search` answer the browser fetched (`{status, body}`) and answers the matches against the
// library. A Discogs 401 reported by the browser flags the account for reconnecting (the token was revoked).
export const POST: RequestHandler = async ({ locals, request, url }) => {
	const guard = await cappedBody(request, url, MATCH_MAX_BYTES);
	if (guard instanceof Response) return guard;
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const b = guard.body as { status?: unknown; body?: unknown } | null | undefined;
	try {
		if (typeof b !== 'object' || b === null || b.status !== 200) {
			throw new DigFailure(b?.status === 401 ? 401 : 400, b?.status === 401 ? 'unauthorized' : 'invalid');
		}
		return json(await matchSearch(env.DB, user.id, b.body), noStore);
	} catch (err) {
		return digErrorResponse(err, env.DB, user.id, 'search');
	}
};
