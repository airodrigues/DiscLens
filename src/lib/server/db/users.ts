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
