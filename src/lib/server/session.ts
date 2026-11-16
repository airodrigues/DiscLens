import type { Cookies } from '@sveltejs/kit';
import type { User } from '../types';
import { getUserById } from './db/users';

export const SESSION_COOKIE = 'dl_session';
export const COOKIE_PATH = '/disclens';
export const SESSION_DAYS = 365;
const EXTEND_BELOW_DAYS = 300;

/** Shared attributes for every auth cookie. Secure cookies work on http://localhost in Chromium. */
export function cookieOptions(maxAge: number) {
	return { path: COOKIE_PATH, httpOnly: true, secure: true, sameSite: 'lax' as const, maxAge };
}

function hex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// The browser holds the random id; the database only holds its SHA-256, so a leaked
// sessions table cannot be replayed as cookies.
async function storedId(id: string): Promise<string> {
	return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))));
}

export async function createSession(db: D1Database, userId: number, cookies: Cookies): Promise<void> {
	const id = hex(crypto.getRandomValues(new Uint8Array(32)));
	const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
	await db
		.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
		.bind(await storedId(id), userId, expires)
		.run();
	cookies.set(SESSION_COOKIE, id, cookieOptions(SESSION_DAYS * 86400));
}

export async function readSession(db: D1Database, cookies: Cookies): Promise<User | null> {
	const id = cookies.get(SESSION_COOKIE);
	if (!id || !/^[0-9a-f]{64}$/.test(id)) return null;
	const key = await storedId(id);
	const row = await db
		.prepare('SELECT user_id, expires_at FROM sessions WHERE id = ?')
		.bind(key)
		.first<{ user_id: number; expires_at: string }>();
	if (!row) return null;
	if (new Date(row.expires_at).getTime() <= Date.now()) {
		await db.prepare('DELETE FROM sessions WHERE id = ?').bind(key).run();
		return null;
	}
	// A used session slides: back to a full year once fewer than 300 days remain (one write every ~65 days at most).
	if (new Date(row.expires_at).getTime() - Date.now() < EXTEND_BELOW_DAYS * 86400_000) {
		const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
		await db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').bind(expires, key).run();
		cookies.set(SESSION_COOKIE, id, cookieOptions(SESSION_DAYS * 86400));
	}
	return getUserById(db, row.user_id);
}

export async function destroySession(db: D1Database, cookies: Cookies): Promise<void> {
	const id = cookies.get(SESSION_COOKIE);
	if (id) await db.prepare('DELETE FROM sessions WHERE id = ?').bind(await storedId(id)).run();
	cookies.delete(SESSION_COOKIE, { path: COOKIE_PATH });
}
