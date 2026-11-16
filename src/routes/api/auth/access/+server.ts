import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { readRequestToken } from '../../../../lib/server/auth-flow';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { signUrl } from '../../../../lib/server/discogs/sign';
import { badRequest, guardedBody, noStore } from '../../../../lib/server/post-guard';
import type { RequestHandler } from './$types';

// Step 3: back from Discogs. Only a login that began here (same request token in dl_oauth) gets the signed URL.
export const POST: RequestHandler = async ({ request, url, cookies }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const b = (typeof guard.body === 'object' && guard.body !== null ? guard.body : {}) as Record<string, unknown>;
	if (typeof b.oauthToken !== 'string' || typeof b.verifier !== 'string' || !b.verifier || b.verifier.length > 200) return badRequest();
	const pending = await readRequestToken(env.TOKEN_ENC_KEY, cookies);
	if (!pending || pending.key !== b.oauthToken) return badRequest();
	const signed = await signUrl(discogsEnv(url), url.origin, '/oauth/access_token', {}, pending, { oauth_verifier: b.verifier });
	return json({ url: signed }, noStore);
};
