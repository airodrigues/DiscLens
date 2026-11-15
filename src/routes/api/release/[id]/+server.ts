import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { digClientFor, digErrorResponse, getReleaseDetail } from '../../../../lib/server/dig';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, cookies, request, params, url }) => {
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	if (!/^\d{1,12}$/.test(params.id)) return json({ error: 'bad_request' }, { status: 400 });
	try {
		const client = await digClientFor(discogsEnv(url), env.DB, user.id, request);
		return json(await getReleaseDetail(env.DB, user.id, client, user.currency, Number(params.id)));
	} catch (err) {
		return digErrorResponse(err, env.DB, cookies, 'release');
	}
};
