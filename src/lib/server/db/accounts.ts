import { encrypt } from '../crypto';

const CODE_TTL_MS = 10 * 60_000;
const MAX_FAILURES = 30;

function hex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(text: string): Promise<string> {
	return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

/** The account key: hex SHA-256 of `key + '\n' + secret` of the Discogs access token. */
export function tokenHash(t: { key: string; secret: string }): Promise<string> {
	return sha256(`${t.key}\n${t.secret}`);
}

/**
 * The account for a freshly obtained access token.
 * - A known token hash is that account; its stored token is left as it is.
 * - A new token from the logged-in account whose Discogs id matches the claimed one replaces that account's token.
 * - Anything else is a new account.
 */
export async function findOrCreateAccount(
	db: D1Database,
	encKey: string,
	t: { key: string; secret: string },
	current: { userId: number; discogsId: number | null } | null,
	claimedDiscogsId: number | null
): Promise<{ userId: number; created: boolean }> {
	const hash = await tokenHash(t);
	const hit = await db.prepare('SELECT id FROM users WHERE token_hash = ?').bind(hash).first<{ id: number }>();
	if (hit) return { userId: hit.id, created: false };

	const tokenEnc = await encrypt(JSON.stringify({ key: t.key, secret: t.secret }), encKey, 'user-token');
	if (current && claimedDiscogsId !== null && current.discogsId === claimedDiscogsId) {
		await db
			.prepare('UPDATE users SET token_enc = ?, token_hash = ? WHERE id = ?')
			.bind(tokenEnc, hash, current.userId)
			.run();
		return { userId: current.userId, created: false };
	}

	const res = await db
		.prepare(
			`INSERT INTO users (username, currency, token_enc, token_hash, discogs_id, created_at) VALUES ('', 'USD', ?, ?, ?, ?)`
		)
		.bind(tokenEnc, hash, claimedDiscogsId, new Date().toISOString())
		.run();
	return { userId: res.meta.last_row_id as number, created: true };
}

/** Uniform 6-digit code (rejection sampling keeps the modulo unbiased). */
function randomCode(): string {
	const limit = 4_294_000_000; // largest multiple of 1e6 below 2^32
	const buf = new Uint32Array(1);
	do crypto.getRandomValues(buf);
	while (buf[0] >= limit);
	return String(buf[0] % 1_000_000).padStart(6, '0');
}

/** A new single-use code for the user; their previous codes stop working. Only its SHA-256 is stored. */
export async function issueDeviceCode(
	db: D1Database,
	userId: number,
	now: Date = new Date()
): Promise<{ code: string; expiresAt: string }> {
	const expiresAt = new Date(now.getTime() + CODE_TTL_MS).toISOString();
	await db.prepare('DELETE FROM device_codes WHERE user_id = ? OR expires_at <= ?').bind(userId, now.toISOString()).run();
	for (let attempt = 0; attempt < 10; attempt++) {
		const code = randomCode();
		const res = await db
			.prepare('INSERT OR IGNORE INTO device_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)')
			.bind(await sha256(code), userId, expiresAt)
			.run();
		if (res.meta.changes === 1) return { code, expiresAt };
	}
	throw new Error('could not allocate a device code');
}

/** The user id the code belongs to (the code is consumed), or why it did not work. */
export async function redeemDeviceCode(
	db: D1Database,
	code: string,
	now: Date = new Date()
): Promise<number | 'invalid' | 'rate_limited'> {
	// Failures are counted globally per 10-minute window (the ISO string up to the tens-of-minutes digit).
	const window = now.toISOString().slice(0, 15);
	const failures = await db
		.prepare('SELECT count FROM device_code_failures WHERE window = ?')
		.bind(window)
		.first<{ count: number }>();
	if ((failures?.count ?? 0) >= MAX_FAILURES) return 'rate_limited';

	const row = /^\d{6}$/.test(code)
		? await db
				.prepare('DELETE FROM device_codes WHERE code_hash = ? AND expires_at > ? RETURNING user_id')
				.bind(await sha256(code), now.toISOString())
				.first<{ user_id: number }>()
		: null;
	if (row) return row.user_id;

	await db
		.prepare(
			'INSERT INTO device_code_failures (window, count) VALUES (?, 1) ON CONFLICT(window) DO UPDATE SET count = count + 1'
		)
		.bind(window)
		.run();
	return 'invalid';
}
