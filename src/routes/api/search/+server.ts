import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { discogsEnv } from '../../../lib/server/discogs-env';
import { digClientFor, digErrorResponse, searchReleases } from '../../../lib/server/dig';
import { parseSearchParams } from '../../../lib/server/discogs/search';
import { apiUser } from '../../../lib/server/require-user';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, cookies, request, url }) => {
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const params = parseSearchParams(url.searchParams);
	if (!params) return json({ error: 'bad_request' }, { status: 400 });
	try {
		const client = await digClientFor(discogsEnv(url), env.DB, user.id, request);
		return json(await searchReleases(env.DB, user.id, client, params));
	} catch (err) {
		return digErrorResponse(err, env.DB, cookies, 'search');
	}
};
