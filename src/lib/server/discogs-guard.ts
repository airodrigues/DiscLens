import { redirect, type Cookies } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import { DiscogsError } from './discogs/client';
import { destroySession } from './session';

/**
 * Wrap any server load/endpoint code that calls Discogs with the user's token. If Discogs answers 401
 * the token was revoked: end the session and send the user to the landing page to reconnect.
 */
export async function withDiscogsAuth<T>(db: D1Database, cookies: Cookies, fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof DiscogsError && err.status === 401) {
			await destroySession(db, cookies);
			redirect(303, `${href('/')}?auth=expired`);
		}
		throw err;
	}
}
