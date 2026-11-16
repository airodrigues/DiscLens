import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { basePath } from '#lib/i18n.js';
import { AUTHORIZE_URL, parseTokenPair, sealRequestToken } from '../../../../lib/server/auth-flow';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { mockActive } from '../../../../lib/server/discogs/mock';
import { badRequest, guardedBody, noStore } from '../../../../lib/server/post-guard';
import type { RequestHandler } from './$types';

// dl_oauth is not a credential: any same-origin script may seal its own pair here, and that is harmless (see `complete`,
// which enforces single use by deleting the cookie and keys accounts by the access token, not by this cookie).
// Step 2: the browser hands over the request token it got; it is sealed in dl_oauth and the page to authorize is returned.
export const POST: RequestHandler = async ({ request, url, cookies }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const pair = parseTokenPair(guard.body);
	if (!pair) return badRequest();
	await sealRequestToken(env.TOKEN_ENC_KEY, cookies, pair);
	if (mockActive(discogsEnv(url))) {
		// Skip Discogs: bounce straight back to our own callback with a fake verifier.
		const back = new URL(`${url.origin}${basePath()}/auth/callback`);
		back.searchParams.set('oauth_token', pair.key);
		back.searchParams.set('oauth_verifier', 'mock-verifier');
		return json({ authorizeUrl: back.toString() }, noStore);
	}
	return json({ authorizeUrl: `${AUTHORIZE_URL}?oauth_token=${encodeURIComponent(pair.key)}` }, noStore);
};
