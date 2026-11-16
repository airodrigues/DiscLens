import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { parseTokenPair, readRequestToken } from '../../../../lib/server/auth-flow';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { signUrl } from '../../../../lib/server/discogs/sign';
import { badRequest, guardedBody, noStore } from '../../../../lib/server/post-guard';
import type { RequestHandler } from './$types';

// Step 4: the access token is not stored yet, so the browser posts it back once to get /oauth/identity signed.
// The dl_oauth cookie (not consumed here) proves a login is in progress.
export const POST: RequestHandler = async ({ request, url, cookies }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const token = parseTokenPair(guard.body);
	if (!token || !(await readRequestToken(env.TOKEN_ENC_KEY, cookies))) return badRequest();
	return json({ url: await signUrl(discogsEnv(url), url.origin, '/oauth/identity', {}, token) }, noStore);
};
