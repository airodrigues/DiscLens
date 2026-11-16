import { encrypt } from '../crypto';

const CODE_TTL_MS = 10 * 60_000;
const MAX_FAILURES = 30;
/** One address may fail this many times per window before it alone is limited. */
export const MAX_IP_FAILURES = 10;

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
		try {
			const swap = await db
				.prepare('UPDATE users SET token_enc = ?, token_hash = ?, reconnect_needed_at = NULL WHERE id = ?')
				.bind(tokenEnc, hash, current.userId)
				.run();
			// 0 changes: the account vanished (deleted in another tab); fall through to a new account.
			if (swap.meta.changes === 1) return { userId: current.userId, created: false };
		} catch (err) {
			// A parallel login stored this very token first: that account is the answer.
			const raced = await db.prepare('SELECT id FROM users WHERE token_hash = ?').bind(hash).first<{ id: number }>();
			if (raced) return { userId: raced.id, created: false };
			throw err;
		}
	}

	try {
		const res = await db
			.prepare(
				`INSERT INTO users (username, currency, token_enc, token_hash, discogs_id, created_at) VALUES ('', 'USD', ?, ?, ?, ?)`
			)
			.bind(tokenEnc, hash, claimedDiscogsId, new Date().toISOString())
			.run();
		return { userId: res.meta.last_row_id as number, created: true };
	} catch (err) {
		// Two completes of the same token raced: the UNIQUE token_hash let one in, the other joins it.
		const raced = await db.prepare('SELECT id FROM users WHERE token_hash = ?').bind(hash).first<{ id: number }>();
		if (raced) return { userId: raced.id, created: false };
		throw err;
	}
}

/** Labels the account with the Discogs identity and clears its scheduled-job state (a fresh login starts clean). */
export async function setAccountIdentity(
	db: D1Database,
	userId: number,
	identity: { id: number; username: string }
): Promise<void> {
	await db.batch([
		db.prepare('UPDATE users SET username = ?, discogs_id = ?, reconnect_needed_at = NULL WHERE id = ?').bind(identity.username, identity.id, userId),
		db.prepare('DELETE FROM job_state WHERE user_id = ?').bind(userId)
	]);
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

/**
 * The key the per-address failure limit counts under. An IPv6 address is reduced to its /64 prefix (one subscriber gets
 * a whole /64, so counting full addresses would let a single machine rotate through them); IPv4 and anything that does
 * not parse stay as they are.
 */
export function ipKey(ip: string): string {
	if (!ip.includes(':')) return ip;
	const addr = ip.split('%')[0].toLowerCase();
	const [head, tail, extra] = addr.split('::');
	if (extra !== undefined) return ip;
	const groups = (part: string | undefined) => (part ? part.split(':') : []);
	const h = groups(head);
	const t = groups(tail);
	const full = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
	if (full.length < 4 || !full.slice(0, 4).every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
	return full.slice(0, 4).map((g) => g.padStart(4, '0')).join(':') + '::/64';
}

/** The user id the code belongs to (the code is consumed), or why it did not work. */
export async function redeemDeviceCode(
	db: D1Database,
	code: string,
	now: Date = new Date(),
	ip = 'local'
): Promise<number | 'invalid' | 'rate_limited'> {
	// Failures are counted per 10-minute window (the ISO string up to the tens-of-minutes digit): once for everybody,
	// and once per address under the key `<window>|<hash of the address>` (older than a day, both are pruned by the same rule).
	const window = now.toISOString().slice(0, 15);
	const ipWindow = `${window}|${(await sha256(ipKey(ip))).slice(0, 16)}`;
	const spent = await db
		.prepare('SELECT window, count FROM device_code_failures WHERE window IN (?, ?)')
		.bind(window, ipWindow)
		.all<{ window: string; count: number }>();
	const countOf = (w: string) => spent.results.find((r) => r.window === w)?.count ?? 0;
	if (countOf(window) >= MAX_FAILURES || countOf(ipWindow) >= MAX_IP_FAILURES) return 'rate_limited';

	const row = /^\d{6}$/.test(code)
		? await db
				.prepare('DELETE FROM device_codes WHERE code_hash = ? AND expires_at > ? RETURNING user_id')
				.bind(await sha256(code), now.toISOString())
				.first<{ user_id: number }>()
		: null;
	if (row) return row.user_id;

	// The counters move in one statement each and the answer comes from their results, so parallel guesses cannot all
	// pass the check above and then fail: failure 31 overall (or 11 from one address) and later ones are rate-limited.
	const bump = (w: string) =>
		db
			.prepare('INSERT INTO device_code_failures (window, count) VALUES (?, 1) ON CONFLICT(window) DO UPDATE SET count = count + 1 RETURNING count')
			.bind(w);
	const [all, mine] = await db.batch<{ count: number }>([bump(window), bump(ipWindow)]);
	return (all.results[0]?.count ?? 1) > MAX_FAILURES || (mine.results[0]?.count ?? 1) > MAX_IP_FAILURES ? 'rate_limited' : 'invalid';
}
