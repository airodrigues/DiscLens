import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import m16 from '../../migrations/0016_legacy_discogs_id.sql?raw';
import { findOrCreateAccount } from '../../src/lib/server/db/accounts';
import { migrate, statements, TEST_KEY_B64 } from './helpers';

const db = env.DB;

beforeAll(async () => {
	await migrate(db);
});

// Before the browser-calls redesign, users.id WAS the Discogs user id and accounts had no token_hash/discogs_id.
describe('legacy accounts (pre token_hash)', () => {
	it('0016 labels a legacy signed-in account with its Discogs id and leaves token-less rows alone', async () => {
		await db.prepare("INSERT INTO users (id, username, currency, token_enc, created_at) VALUES (33077642, 'legacy', 'BRL', 'enc', '2026-11-15T00:00:00Z')").run();
		await db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (990001, 'seedlike', 'BRL', '2026-11-15T00:00:00Z')").run();
		await db.batch(statements(m16).map((s) => db.prepare(s)));
		const legacy = await db.prepare('SELECT discogs_id FROM users WHERE id = 33077642').first<{ discogs_id: number | null }>();
		const seed = await db.prepare('SELECT discogs_id FROM users WHERE id = 990001').first<{ discogs_id: number | null }>();
		expect(legacy?.discogs_id).toBe(33077642);
		expect(seed?.discogs_id).toBeNull();
	});
	it('reconnecting a legacy account with an active session keeps the same account', async () => {
		const r = await findOrCreateAccount(db, TEST_KEY_B64, { key: 'legacy-k', secret: 'legacy-s' }, { userId: 33077642, discogsId: 33077642 }, 33077642);
		expect(r).toEqual({ userId: 33077642, created: false });
		await db.prepare('DELETE FROM users WHERE id IN (33077642, 990001)').run();
	});
});
