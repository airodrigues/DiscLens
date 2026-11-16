import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { digErrorResponse, DigFailure, matchReleaseDetail } from '../../../../../lib/server/dig';
import { cappedBody, MATCH_MAX_BYTES, noStore } from '../../../../../lib/server/post-guard';
import { apiUser } from '../../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

// Takes the `/releases/{id}` answer (and the master's versions, or null) the browser fetched, plus the `curr_abbr` it
// signed with, and answers the detail. `{status: 401}` reports a revoked token and flags the account for reconnecting.
export const POST: RequestHandler = async ({ locals, request, params, url }) => {
	const guard = await cappedBody(request, url, MATCH_MAX_BYTES);
	if (guard instanceof Response) return guard;
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const b = guard.body as { status?: unknown; release?: unknown; versions?: unknown; currency?: unknown } | null | undefined;
	try {
		if (typeof b !== 'object' || b === null) throw new DigFailure(400, 'invalid');
		if (b.status === 401) throw new DigFailure(401, 'unauthorized');
		if (!/^[1-9]\d{0,11}$/.test(params.id)) throw new DigFailure(400, 'invalid');
		return json(await matchReleaseDetail(env.DB, user, Number(params.id), b.release, b.versions ?? null, b.currency), noStore);
	} catch (err) {
		return digErrorResponse(err, env.DB, user.id, 'release');
	}
};
