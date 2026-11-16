// Server half of the login. Discogs is called by the browser; this side only seals the temporary request token,
// checks what the browser reports, and opens the account and session. No Discogs calls here.
import type { Cookies } from '@sveltejs/kit';
import type { User } from '../types';
import { decrypt, encrypt } from './crypto';
import { findOrCreateAccount, setAccountIdentity } from './db/accounts';
import { cookieOptions, createSession, destroySession } from './session';

export const OAUTH_COOKIE = 'dl_oauth';
const OAUTH_COOKIE_SECONDS = 600;
export const AUTHORIZE_URL = 'https://www.discogs.com/oauth/authorize';

export interface TokenPair {
	key: string;
	secret: string;
}

/** A `{key, secret}` of plain, bounded strings; anything else is null. */
export function parseTokenPair(v: unknown): TokenPair | null {
	if (typeof v !== 'object' || v === null) return null;
	const { key, secret } = v as Record<string, unknown>;
	const ok = (s: unknown): s is string => typeof s === 'string' && s.length >= 1 && s.length <= 500;
	return ok(key) && ok(secret) ? { key, secret } : null;
}

/** The Discogs identity the browser reports: an integer id and a username of 1-100 characters. */
export function parseIdentity(v: unknown): { id: number; username: string } | null {
	if (typeof v !== 'object' || v === null) return null;
	const { id, username } = v as Record<string, unknown>;
	if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return null;
	if (typeof username !== 'string' || username.length < 1 || username.length > 100) return null;
	return { id, username };
}

/** Remembers the temporary request token (encrypted) in dl_oauth for the ten minutes the login may take. */
export async function sealRequestToken(encKey: string, cookies: Cookies, pair: TokenPair): Promise<void> {
	const sealed = await encrypt(JSON.stringify(pair), encKey, 'oauth-cookie');
	cookies.set(OAUTH_COOKIE, sealed, cookieOptions(OAUTH_COOKIE_SECONDS));
}

/** The request token in dl_oauth, or null when there is none or it does not open. */
export async function readRequestToken(encKey: string, cookies: Cookies): Promise<TokenPair | null> {
	const sealed = cookies.get(OAUTH_COOKIE);
	if (!sealed) return null;
	try {
		return parseTokenPair(JSON.parse(await decrypt(sealed, encKey, 'oauth-cookie')));
	} catch {
		return null;
	}
}

export function clearRequestToken(cookies: Cookies): void {
	cookies.delete(OAUTH_COOKIE, { path: cookieOptions(0).path });
}

/**
 * Last login step: the access token and identity come from the browser. The account is found by the token (never by
 * the username), labelled with the identity, and a session replaces any earlier one on this device.
 */
export async function openAccount(
	db: D1Database,
	encKey: string,
	cookies: Cookies,
	token: TokenPair,
	identity: { id: number; username: string },
	current: User | null
): Promise<number> {
	let session: { userId: number; discogsId: number | null } | null = null;
	if (current) {
		const row = await db.prepare('SELECT discogs_id FROM users WHERE id = ?').bind(current.id).first<{ discogs_id: number | null }>();
		if (row) session = { userId: current.id, discogsId: row.discogs_id };
	}
	const { userId } = await findOrCreateAccount(db, encKey, token, session, identity.id);
	await setAccountIdentity(db, userId, identity);
	await destroySession(db, cookies);
	await createSession(db, userId, cookies);
	return userId;
}
