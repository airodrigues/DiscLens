import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runTick } from '../../src/lib/server/jobs/tick';
import { migrate } from './helpers';

const db = env.DB;
const NOW = new Date('2026-11-14T12:00:00.000Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const count = async (sql: string, ...b: unknown[]) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).bind(...b).first<{ n: number }>())!.n;

async function addUser(id: number, o: { created?: number; lastSync?: number | null; token?: boolean } = {}) {
	await db
		.prepare('INSERT INTO users (id, username, currency, token_enc, created_at, last_sync_at) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(id, `u${id}`, 'BRL', o.token === false ? null : 'enc', ago(o.created ?? 90), o.lastSync == null ? null : ago(o.lastSync))
		.run();
}
const session = (id: string, userId: number, expiresInDays: number) =>
	db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').bind(id, userId, ago(-expiresInDays)).run();

beforeAll(() => migrate(db));
beforeEach(() => db.batch(['users', 'sessions', 'device_codes', 'device_code_failures', 'releases', 'price_snapshots', 'fetch_backoff', 'sync_state'].map((t) => db.prepare(`DELETE FROM ${t}`))));

describe('runTick (cleanup only)', () => {
	it('never calls Discogs: the module imports no client and does no fetch', async () => {
		const src = (await import('../../src/lib/server/jobs/tick?raw')).default as string;
		expect(src).not.toMatch(/discogs\/client|fetch\(|api\.discogs\.com/);
	});
	it('deletes expired sessions and keeps live ones', async () => {
		await addUser(1, { lastSync: 0 });
		await session('old', 1, -1);
		await session('live', 1, 100);
		await runTick({ DB: db }, NOW);
		expect(await count("sessions WHERE id = 'old'")).toBe(0);
		expect(await count("sessions WHERE id = 'live'")).toBe(1);
	});
	it('deletes price snapshots older than 90 days and backoff rows 30 days past their retry', async () => {
		await addUser(1, { lastSync: 0 });
		await session('s', 1, 100);
		await db.batch([
			db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles) VALUES (1, 1, 't', 'a', 'LP', 'LP', '[]', '[]')"),
			db.prepare('INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (1, 1, ?, 1, 1), (1, 1, ?, 1, 1)').bind(ago(91).slice(0, 10), ago(89).slice(0, 10)),
			db.prepare('INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) VALUES (1, 1, 1, ?), (1, 2, 1, ?)').bind(ago(31), ago(29))
		]);
		await runTick({ DB: db }, NOW);
		expect(await count('price_snapshots')).toBe(1);
		expect(await count('fetch_backoff')).toBe(1);
	});
	it('deletes expired device codes and device-code failure windows older than a day', async () => {
		await addUser(1, { lastSync: 0 });
		await session('s', 1, 100);
		await db.batch([
			db.prepare('INSERT INTO device_codes (code_hash, user_id, expires_at) VALUES (?, 1, ?), (?, 1, ?)').bind('gone', ago(0.01), 'kept', ago(-0.01)),
			db.prepare('INSERT INTO device_code_failures (window, count) VALUES (?, 3), (?, 2), (?, 1)').bind(ago(1.5).slice(0, 15), ago(0.5).slice(0, 15), NOW.toISOString().slice(0, 15))
		]);
		await runTick({ DB: db }, NOW);
		expect((await db.prepare('SELECT code_hash FROM device_codes').all()).results).toEqual([{ code_hash: 'kept' }]);
		expect(await count('device_code_failures')).toBe(2);
	});
	it('prunes accounts with no session for 30 days (and their data), keeping the active, the recent and the seed users', async () => {
		await addUser(1, { lastSync: 40 }); // orphan: no session, no sync for 40 days
		await addUser(2, { lastSync: 40 });
		await session('live', 2, 10); // has a session
		await addUser(3, { lastSync: 5 }); // no session but synced 5 days ago
		await addUser(4, { created: 10, lastSync: null }); // created 10 days ago, never synced: pruned by the never-synced rule
		await addUser(5, { lastSync: null }); // created 90 days ago, never synced, no session: orphan
		await addUser(6, { lastSync: 40, token: false }); // seed/dev user without a token: never pruned
		await db.prepare("INSERT INTO releases (user_id, id, title, artist, format, format_text, genres, styles) VALUES (1, 1, 't', 'a', 'LP', 'LP', '[]', '[]')").run();
		await runTick({ DB: db }, NOW);
		expect((await db.prepare('SELECT id FROM users ORDER BY id').all()).results.map((r) => r.id)).toEqual([2, 3, 6]);
		expect(await count('releases')).toBe(0);
	});
	it('never deletes an account created within 30 days; an orphan needs created_at and last_sync_at both older than 30 days', async () => {
		await addUser(1, { created: 10, lastSync: 60 }); // odd data, but created recently: kept
		await addUser(2, { created: 29, lastSync: null }); // never synced for over 2 days: pruned by that rule
		await addUser(3, { created: 31, lastSync: 29 }); // synced within 30 days: kept
		await addUser(4, { created: 31, lastSync: 31 }); // orphan
		await addUser(5, { created: 31, lastSync: null }); // orphan
		await runTick({ DB: db }, NOW);
		expect((await db.prepare('SELECT id FROM users ORDER BY id').all()).results.map((r) => r.id)).toEqual([1, 3]);
	});
	it('prunes an account that never finished a first sync after two days, even with a live session, with its sessions', async () => {
		await addUser(1, { created: 3, lastSync: null });
		await session('minted', 1, 300);
		await addUser(2, { created: 1, lastSync: null }); // young: kept
		await session('fresh', 2, 300);
		await addUser(3, { created: 3, lastSync: 1 }); // synced once: kept
		await session('real', 3, 300);
		await addUser(4, { created: 3, lastSync: null, token: false }); // seed user without a token: kept
		await runTick({ DB: db }, NOW);
		expect((await db.prepare('SELECT id FROM users ORDER BY id').all()).results.map((r) => r.id)).toEqual([2, 3, 4]);
		expect(await count('sessions')).toBe(2);
	});
	it('keeps a never-synced account whose first sync is still moving (a sync_state touched within two days)', async () => {
		await addUser(1, { created: 5, lastSync: null }); // first sync in progress: a step ran yesterday
		await session('s1', 1, 300);
		await db.prepare("INSERT INTO sync_state (user_id, phase, page, pages, updated_at) VALUES (1, 'collection', 3, 40, ?)").bind(ago(1)).run();
		await addUser(2, { created: 5, lastSync: null }); // stalled: the last step was three days ago
		await session('s2', 2, 300);
		await db.prepare("INSERT INTO sync_state (user_id, phase, page, pages, updated_at) VALUES (2, 'collection', 3, 40, ?)").bind(ago(3)).run();
		await runTick({ DB: db }, NOW);
		expect((await db.prepare('SELECT id FROM users ORDER BY id').all()).results.map((r) => r.id)).toEqual([1]);
	});
	it('is idempotent and never throws on an empty database', async () => {
		await expect(runTick({ DB: db }, NOW)).resolves.toBeDefined();
		await expect(runTick({ DB: db }, NOW)).resolves.toBeDefined();
	});
});
