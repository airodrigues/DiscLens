import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { basePath, href } from '#lib/i18n.js';
import { beginLogin } from '../../../lib/server/auth-flow';
import { authFailureLine } from '../../../lib/server/log';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	let target: string;
	try {
		target = await beginLogin(env, cookies, `${url.origin}${basePath()}/auth/callback`);
	} catch (err) {
		console.error(authFailureLine('login', err));
		redirect(303, `${href('/')}?auth=error`);
	}
	redirect(303, target);
};
