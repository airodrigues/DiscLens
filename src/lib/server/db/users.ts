import type { User } from '../../types';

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

export async function getLastSyncAt(db: D1Database, id: number): Promise<string | null> {
	const row = await db
		.prepare('SELECT last_sync_at FROM users WHERE id = ?')
		.bind(id)
		.first<{ last_sync_at: string | null }>();
	return row?.last_sync_at ?? null;
}

/**
 * Insert or refresh a user after OAuth login. The encrypted token never leaves the server. A fresh token also
 * clears the user's scheduled-job state (auth_failed_at and the done flags).
 */
export async function upsertUser(
	db: D1Database,
	u: { id: number; username: string; currency: string; tokenEnc: string }
): Promise<void> {
	await db.batch([
		db
			.prepare(
				`INSERT INTO users (id, username, currency, token_enc, created_at) VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET username = excluded.username, currency = excluded.currency, token_enc = excluded.token_enc`
			)
			.bind(u.id, u.username, u.currency, u.tokenEnc, new Date().toISOString()),
		db.prepare('DELETE FROM job_state WHERE user_id = ?').bind(u.id)
	]);
}

/** For server code that must call Discogs on the user's behalf. Never pass the result to a client. */
export async function getUserWithToken(
	db: D1Database,
	id: number
): Promise<{ user: User; tokenEnc: string | null } | null> {
	const user = await getUserById(db, id);
	if (!user) return null;
	const row = await db.prepare('SELECT token_enc FROM users WHERE id = ?').bind(id).first<{ token_enc: string | null }>();
	return { user, tokenEnc: row?.token_enc ?? null };
}

/** Deletes the user; collection, wants, sync state and sessions cascade. */
export async function deleteUser(db: D1Database, id: number): Promise<void> {
	await db.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
}
