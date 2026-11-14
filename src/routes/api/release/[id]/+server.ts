import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { digClientFor, digErrorResponse, getLibrary, getReleaseDetail } from '../../../../lib/server/dig';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, cookies, request, params }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	if (!/^\d{1,12}$/.test(params.id)) return json({ error: 'bad_request' }, { status: 400 });
	try {
		const client = await digClientFor(env, env.DB, locals.user.id, request);
		const library = await getLibrary(env.DB, locals.user.id);
		return json(await getReleaseDetail(env.DB, client, locals.user.currency, Number(params.id), library));
	} catch (err) {
		return digErrorResponse(err, env.DB, cookies, 'release');
	}
};
