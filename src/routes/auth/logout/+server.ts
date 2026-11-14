import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import { destroySession } from '../../../lib/server/session';
import type { RequestHandler } from './$types';

// POST only: a GET must never end a session (links, prefetch and cross-site images could trigger it).
export const POST: RequestHandler = async ({ cookies }) => {
	await destroySession(env.DB, cookies);
	redirect(303, href('/'));
};
