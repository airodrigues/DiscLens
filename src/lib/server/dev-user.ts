import type { Cookies } from '@sveltejs/kit';
import { isLocalHost } from './discogs/mock';

/**
 * The dev-only fallback user id: honored only when DEV_USER_ID is set AND the request is addressed to localhost or
 * 127.0.0.1. The cookie dl_dev_user=<id> overrides it; 0 (or anything invalid) means signed out. Null = no dev user.
 */
export function devUserId(env: { DEV_USER_ID?: string }, cookies: Cookies, url: URL): number | null {
	if (!env.DEV_USER_ID || !isLocalHost(url.hostname)) return null;
	const id = Number(cookies.get('dl_dev_user') ?? env.DEV_USER_ID);
	return Number.isInteger(id) && id > 0 ? id : null;
}
