import { json } from '@sveltejs/kit';
import { basePath } from '#lib/i18n.js';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { signUrl } from '../../../../lib/server/discogs/sign';
import { guardedBody, noStore } from '../../../../lib/server/post-guard';
import type { RequestHandler } from './$types';

// Step 1: the browser asks Discogs for a request token; this answers with the signed URL (consumer key only).
export const POST: RequestHandler = async ({ request, url }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const callback = `${url.origin}${basePath()}/auth/callback`;
	const signed = await signUrl(discogsEnv(url), url.origin, '/oauth/request_token', {}, undefined, { oauth_callback: callback });
	return json({ url: signed }, noStore);
};
