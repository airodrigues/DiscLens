import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { digClientFor, digErrorResponse, getLibrary, searchReleases } from '../../../lib/server/dig';
import { parseSearchParams } from '../../../lib/server/discogs/search';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, cookies, request, url }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	const params = parseSearchParams(url.searchParams);
	if (!params) return json({ error: 'bad_request' }, { status: 400 });
	try {
		const client = await digClientFor(env, env.DB, locals.user.id, request);
		return json(await searchReleases(client, params, await getLibrary(env.DB, locals.user.id)));
	} catch (err) {
		return digErrorResponse(err, env.DB, cookies, 'search');
	}
};
