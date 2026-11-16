import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../../seed/dev.sql?raw';
import { getShell } from '../../src/lib/server/db/library';
import { countingDb } from './counting-db';
import { migrate } from './helpers';

const db = env.DB;

function statements(sql: string): string[] {
	return sql
		.replaceAll('\r', '')
		.split(/;[ \t]*\n/)
		.map((s) =>
			s
				.split('\n')
				.filter((l) => !l.trim().startsWith('--'))
				.join('\n')
				.trim()
		)
		.filter(Boolean);
}

beforeAll(async () => {
	await migrate(db);
	await db.batch(statements(seed).map((s) => db.prepare(s)));
});

describe('root layout data (every navigation)', () => {
	it('counts and last sync of seed users are what the two old queries gave', async () => {
		for (const id of [1, 2, 3]) {
			const n = async (sql: string) => (await db.prepare(sql).bind(id).first<{ n: number }>())!.n;
			const last = await db.prepare('SELECT last_sync_at FROM users WHERE id = ?').bind(id).first<{ last_sync_at: string | null }>();
			const shell = await getShell(db, id);
			// a synced user with items gets the badge from this first call (lazy compute); the empty user has none
			expect(shell.badge.badge === null).toBe(id === 2);
			expect(shell).toEqual({
				counts: {
					collection: await n('SELECT COUNT(*) AS n FROM collection_items WHERE user_id = ?'),
					wants: await n('SELECT COUNT(*) AS n FROM wants WHERE user_id = ?')
				},
				lastSyncAt: last?.last_sync_at ?? null,
				reconnectNeeded: false,
				// seed users 1 and 3 have already seen their badge reveal
				badge: { badge: shell.badge.badge, seenGenre: id === 2 ? null : 'Rock' }
			});
		}
		expect((await getShell(db, 3)).counts).toEqual({ collection: 130, wants: expect.any(Number) });
	});

	it('computes the badge once: the first call batches the compute, the second is one statement and does no compute', async () => {
		const at = async () => (await db.prepare('SELECT badge_at FROM users WHERE id = 31').first<{ badge_at: string | null }>())!.badge_at;
		expect(await at()).toBeNull();
		const first = countingDb(db);
		const a = await getShell(first.db, 31);
		expect(a.badge.badge).toMatchObject({ genre: 'Latin', count: 8, total: 12 });
		expect(first.stats.trips).toBe(2); // the shell select, then one batch (update + re-read)
		const stamped = await at();
		expect(stamped).not.toBeNull();
		const second = countingDb(db);
		const b = await getShell(second.db, 31);
		expect(b.badge).toEqual(a.badge);
		expect(second.stats.trips).toBe(1);
		expect(await at()).toBe(stamped);
	});

	it('is one statement and one D1 round trip once the badge is computed', async () => {
		await getShell(db, 3);
		const c = countingDb(db);
		await getShell(c.db, 3);
		expect(c.stats.trips).toBe(1);
		expect(c.stats.rows).toBe(1);
		expect(c.stats.maxBinds).toBe(1);
	});

	it('an unknown user gets zeros, not an error', async () => {
		expect(await getShell(db, 424242)).toEqual({ counts: { collection: 0, wants: 0 }, lastSyncAt: null, reconnectNeeded: false, badge: { badge: null, seenGenre: null } });
	});
});
