import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import { releaseSyncLock } from '../../../lib/server/db/sync';
import { destroySession, readSession } from '../../../lib/server/session';
import type { RequestHandler } from './$types';

// POST only: a GET must never end a session (links, prefetch and cross-site images could trigger it).
export const POST: RequestHandler = async ({ cookies }) => {
	// A sync step claimed by this browser would hold the lock for 30 s after the session is gone; the next login would wait for it.
	const user = await readSession(env.DB, cookies);
	if (user) await releaseSyncLock(env.DB, user.id);
	await destroySession(env.DB, cookies);
	redirect(303, href('/'));
};
