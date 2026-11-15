import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import { discogsEnv } from '../../../lib/server/discogs-env';
import { completeLogin } from '../../../lib/server/auth-flow';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const ok = await completeLogin(discogsEnv(url), env.DB, cookies, {
		oauthToken: url.searchParams.get('oauth_token'),
		verifier: url.searchParams.get('oauth_verifier')
	});
	if (!ok) redirect(303, `${href('/')}?auth=error`);
	redirect(303, `${href('/settings')}?sync=1`);
};
