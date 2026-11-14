import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import { destroySession } from '../../../lib/server/session';
import type { RequestHandler } from './$types';

// GET is kept because the settings page signs out with a plain link; both end the session.
const logout: RequestHandler = async ({ cookies }) => {
	await destroySession(env.DB, cookies);
	redirect(303, href('/'));
};

export const GET = logout;
export const POST = logout;
