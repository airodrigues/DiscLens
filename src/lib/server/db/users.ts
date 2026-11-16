import type { User } from '../../types';
import { clearUserPrices } from './sync';

export async function getUserById(db: D1Database, id: number): Promise<User | null> {
	const row = await db
		.prepare('SELECT id, username, currency, locale FROM users WHERE id = ?')
		.bind(id)
		.first<{ id: number; username: string; currency: string; locale: string }>();
	if (!row) return null;
	return {
		id: row.id,
		username: row.username,
		currency: row.currency,
		locale: row.locale === 'en' ? 'en' : 'pt'
	};
}

/**
 * Insert or refresh a user after OAuth login. The encrypted token never leaves the server. A fresh token also
 * clears the user's scheduled-job state (auth_failed_at and the done flags).
 */
export async function upsertUser(
	db: D1Database,
	u: { id: number; username: string; currency: string; tokenEnc: string }
): Promise<void> {
	const before = await db.prepare('SELECT currency FROM users WHERE id = ?').bind(u.id).first<{ currency: string }>();
	// A changed currency deletes the user's prices in the same batch (they are always in the current currency).
	const clear = before && before.currency !== u.currency ? clearUserPrices(db, u.id) : [];
	await db.batch([
		...clear,
		db
			.prepare(
				`INSERT INTO users (id, username, currency, token_enc, created_at) VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET username = excluded.username, currency = excluded.currency, token_enc = excluded.token_enc`
			)
			.bind(u.id, u.username, u.currency, u.tokenEnc, new Date().toISOString()),
		db.prepare('DELETE FROM job_state WHERE user_id = ?').bind(u.id)
	]);
}

/** Sets the user's currency; a changed one also deletes the user's prices (they are always in the current currency). */
export async function setCurrency(db: D1Database, id: number, currency: string): Promise<void> {
	const before = await db.prepare('SELECT currency FROM users WHERE id = ?').bind(id).first<{ currency: string }>();
	if (!before) return;
	const clear = before.currency !== currency ? clearUserPrices(db, id) : [];
	await db.batch([...clear, db.prepare('UPDATE users SET currency = ? WHERE id = ?').bind(currency, id)]);
}

/** For server code that must call Discogs on the user's behalf. Never pass the result to a client. */
export async function getUserWithToken(
	db: D1Database,
	id: number
): Promise<{ user: User; tokenEnc: string | null; reconnectNeeded: boolean } | null> {
	const user = await getUserById(db, id);
	if (!user) return null;
	const row = await db
		.prepare('SELECT token_enc, reconnect_needed_at FROM users WHERE id = ?')
		.bind(id)
		.first<{ token_enc: string | null; reconnect_needed_at: string | null }>();
	return { user, tokenEnc: row?.token_enc ?? null, reconnectNeeded: !!row?.reconnect_needed_at };
}

/** Deletes the user; collection, wants, sync state and sessions cascade. */
export async function deleteUser(db: D1Database, id: number): Promise<void> {
	await db.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
}

/**
 * Discogs refused this account's token (reported by the browser, so always an inference): the session stays, the app
 * asks the person to reconnect, and a login from the live session swaps the token into this same account (see
 * findOrCreateAccount), which clears the flag.
 */
export async function flagReconnect(db: D1Database, userId: number, now: Date = new Date()): Promise<void> {
	await db
		.prepare('UPDATE users SET reconnect_needed_at = COALESCE(reconnect_needed_at, ?) WHERE id = ?')
		.bind(now.toISOString(), userId)
		.run();
}

export async function needsReconnect(db: D1Database, userId: number): Promise<boolean> {
	const row = await db.prepare('SELECT reconnect_needed_at AS at FROM users WHERE id = ?').bind(userId).first<{ at: string | null }>();
	return !!row?.at;
}

/** The answer routes give once an account is flagged: 403 with a code the clients recognise (a 401 means "no session"). */
export const RECONNECT_BODY = { error: 'reconnect_needed' } as const;
