import { redirect } from '@sveltejs/kit';
import { basePath, href } from '#lib/i18n.js';
import { discogsEnv } from '../../../lib/server/discogs-env';
import { beginLogin } from '../../../lib/server/auth-flow';
import { authFailureLine } from '../../../lib/server/log';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	let target: string;
	try {
		target = await beginLogin(discogsEnv(url), cookies, `${url.origin}${basePath()}/auth/callback`);
	} catch (err) {
		console.error(authFailureLine('login', err));
		redirect(303, `${href('/')}?auth=error`);
	}
	// The real flow leaves the app for Discogs' authorize page; no other outside address is allowed.
	redirect(303, target, { external: ['https://www.discogs.com', 'https://discogs.com'] });
};
