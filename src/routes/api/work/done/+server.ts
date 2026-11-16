import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { cappedBody, badRequest, MATCH_MAX_BYTES, noStore } from '../../../../lib/server/post-guard';
import { apiUser } from '../../../../lib/server/require-user';
import { flagReconnect, RECONNECT_BODY } from '../../../../lib/server/db/users';
import { applyWork, MAX_RESULTS, type WorkResult } from '../../../../lib/server/work';
import type { RequestHandler } from './$types';

// Takes the raw Discogs answers the browser fetched for the tasks /api/work/next handed out, validates and stores them.
export const POST: RequestHandler = async ({ locals, request, url }) => {
	const guard = await cappedBody(request, url, MATCH_MAX_BYTES);
	if (guard instanceof Response) return guard;
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const b = guard.body as { results?: unknown } | null | undefined;
	if (typeof b !== 'object' || b === null || !Array.isArray(b.results) || b.results.length > MAX_RESULTS) return badRequest();
	const ok = b.results.every(
		(r) =>
			typeof r === 'object' &&
			r !== null &&
			((r as WorkResult).kind === 'enrich' || (r as WorkResult).kind === 'price') &&
			Number.isInteger((r as WorkResult).releaseId) &&
			Number.isInteger((r as WorkResult).status) &&
			typeof (r as WorkResult).currency === 'string'
	);
	if (!ok) return badRequest();
	const results = b.results as WorkResult[];
	// The browser inferred a refused token: same outcome as a sync step (the account is flagged, the session stays).
	if (results.some((r) => r.status === 401)) {
		await flagReconnect(env.DB, user.id);
		return json(RECONNECT_BODY, { status: 403 });
	}
	const applied = await applyWork(env.DB, user, results);
	// `at`: server time after the write, so the dashboard can tell which live answers its next read already includes.
	return json({ ...applied, at: Date.now() }, noStore);
};
