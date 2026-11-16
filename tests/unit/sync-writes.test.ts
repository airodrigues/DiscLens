import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDiscogsClient } from './support/discogs-client';
import { createMockFetch } from '../../src/lib/server/discogs/mock';
import { upsertUser } from '../../src/lib/server/db/users';
import type { User } from '../../src/lib/types';
import { migrate } from './helpers';
import { runSyncStep } from './sync-helpers';

const db = env.DB;
const user: User = { id: 9101, username: 'mockuser', currency: 'BRL', locale: 'pt' };

/** The database with every batch's rows_written (index entries included, like the D1 bill) added up. */
function writeCounter() {
	const tally = { written: 0 };
	const proxy = new Proxy(db, {
		get(t, p) {
			const v = Reflect.get(t, p, t);
			if (p === 'batch')
				return async (...a: Parameters<D1Database['batch']>) => {
					const out = await t.batch(...a);
					for (const r of out) tally.written += (r.meta as { rows_written?: number }).rows_written ?? 0;
					return out;
				};
			return typeof v === 'function' ? v.bind(t) : v;
		}
	});
	return { db: proxy as D1Database, tally };
}

async function fullSync(database: D1Database) {
	const client = createDiscogsClient({ consumerKey: 'k', consumerSecret: 's', fetch: createMockFetch() });
	for (let i = 0; i < 30; i++) {
		const p = await runSyncStep(database, client, user);
		expect(p.error).toBeNull();
		if (p.phase === 'done') return;
	}
	throw new Error('sync did not finish');
}

beforeAll(() => migrate(db));
beforeEach(async () => {
	await db.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
	await upsertUser(db, { id: user.id, username: 'mockuser', currency: 'BRL', tokenEnc: 'x' });
});

describe('re-sync write cost', () => {
	it('a second full sync of an unchanged collection writes almost nothing', async () => {
		await fullSync(db);
		const items = (await db.prepare('SELECT COUNT(*) AS n FROM collection_items WHERE user_id = ?').bind(user.id).first<{ n: number }>())!.n;
		expect(items).toBeGreaterThan(100);
		const c = writeCounter();
		await fullSync(c.db);
		// folders, sync_state per step, collection_value, user stamp, badge: a handful of rows, not one per item
		expect(c.tally.written).toBeLessThanOrEqual(25);
		const after = (await db.prepare('SELECT COUNT(*) AS n FROM collection_items WHERE user_id = ?').bind(user.id).first<{ n: number }>())!.n;
		expect(after).toBe(items);
	});

	it('still removes rows Discogs no longer lists, and keeps changed rows up to date', async () => {
		await fullSync(db);
		const gone = await db.prepare('SELECT instance_id FROM collection_items WHERE user_id = ? LIMIT 1').bind(user.id).first<{ instance_id: number }>();
		await db.prepare('INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) SELECT user_id, 99999999, release_id, folder_id, date_added FROM collection_items WHERE user_id = ? LIMIT 1').bind(user.id).run();
		await db.prepare('UPDATE releases SET title = ? WHERE user_id = ? AND id = (SELECT release_id FROM collection_items WHERE user_id = ? LIMIT 1)').bind('OLD', user.id, user.id).run();
		await fullSync(db);
		expect(await db.prepare('SELECT 1 FROM collection_items WHERE user_id = ? AND instance_id = 99999999').bind(user.id).first()).toBeNull();
		expect(await db.prepare("SELECT 1 FROM releases WHERE user_id = ? AND title = 'OLD'").bind(user.id).first()).toBeNull();
		expect(gone).not.toBeNull();
	});
});
