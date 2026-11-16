import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCollection, getShell, getFolders, getCollectionValue, getWants } from '../../src/lib/server/db/library';
import { getSyncState } from '../../src/lib/server/db/sync';
import { upsertUser } from '../../src/lib/server/db/users';
import {
	DiscogsError,
	createDiscogsClient,
	type DiscogsClient
} from '../../src/lib/server/discogs/client';
import { createMockFetch, forcedMockFail, parseMockFail } from '../../src/lib/server/discogs/mock';
import { applySyncResponses, nextSyncRequests, SyncBusyError, type SyncProgress } from '../../src/lib/server/sync';
import type { User } from '../../src/lib/types';
import { migrate } from './helpers';
import { answer, plainSigner, runSyncStep } from './sync-helpers';

const db = env.DB;
const user: User = { id: 9001, username: 'mockuser', currency: 'BRL', locale: 'pt' };

const mockClient = (): DiscogsClient =>
	createDiscogsClient({ consumerKey: 'k', consumerSecret: 's', fetch: createMockFetch() });

/** The fixture-backed client with hooks: `before` may throw, `after` may edit the parsed response. */
function hooked(
	before?: (path: string, query?: Record<string, string | number>) => void | Promise<void>,
	after?: (path: string, data: any, query?: Record<string, string | number>) => void
): DiscogsClient {
	const base = mockClient();
	return {
		async get<T>(path: string, query?: Record<string, string | number>) {
			await before?.(path, query);
			const res = await base.get<T>(path, query);
			after?.(path, res.data, query);
			return res;
		}
	};
}

const failOnce = (match: (path: string, q?: Record<string, string | number>) => boolean, make: () => unknown) => {
	let done = false;
	return (path: string, q?: Record<string, string | number>) => {
		if (!done && match(path, q)) {
			done = true;
			throw make();
		}
	};
};
const isCollectionPage = (n: number) => (p: string, q?: Record<string, string | number>) =>
	p.endsWith('/collection/folders/0/releases') && q?.page === n;

async function syncToDone(client: DiscogsClient, max = 20, database: D1Database = db): Promise<SyncProgress[]> {
	const seen: SyncProgress[] = [];
	for (let i = 0; i < max; i++) {
		const p = await runSyncStep(database, client, user);
		seen.push(p);
		if (p.phase === 'done' || p.error) break;
	}
	return seen;
}

const n = async (sql: string) => (await db.prepare(sql).first<{ n: number }>())!.n;

beforeAll(() => migrate(db));
beforeEach(async () => {
	await db.batch([db.prepare('DELETE FROM users'), db.prepare('DELETE FROM releases')]);
	await upsertUser(db, { id: user.id, username: user.username, currency: 'BRL', tokenEnc: 'x' });
});

describe('full sync against the fixtures', () => {
	it('walks folders, 2 collection pages, 1 wants page and the value, then is done', async () => {
		const steps = await syncToDone(mockClient());
		expect(steps.map((s) => `${s.phase}:${s.page}/${s.pages}`)).toEqual([
			'collection:1/null',
			'collection:2/2',
			'wants:1/null',
			'value:1/null',
			'done:1/null'
		]);
		expect(steps.every((s) => s.error === null)).toBe(true);
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 150, wants: 12 });
		expect(await getFolders(db, user.id)).toHaveLength(2);
		expect(await getCollectionValue(db, user.id)).toEqual({
			fetchedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
			minimum: 'R$1,200.00',
			median: 'R$3,400.00',
			maximum: 'R$9,800.00'
		});
		const u = await db.prepare('SELECT last_sync_at FROM users WHERE id = ?').bind(user.id).first<{ last_sync_at: string }>();
		expect(u!.last_sync_at).toBeTruthy();
		expect(await getSyncState(db, user.id)).toMatchObject({ phase: 'done', error: null });
	});

	it("reaching done resets the user's scheduled-job flags (new holdings may exist) and nobody else's", async () => {
		await upsertUser(db, { id: 9002, username: 'other', currency: 'USD', tokenEnc: 'x' });
		await db
			.prepare("INSERT OR REPLACE INTO job_state (user_id, served_at, enrich_done, snap_day, unpriced_done, stale_day, auth_failed_at) VALUES (?, 's', 1, '2026-11-14', 1, '2026-11-14', 'f'), (9002, 's', 1, '2026-11-14', 1, '2026-11-14', NULL)")
			.bind(user.id)
			.run();
		const steps = await syncToDone(mockClient());
		expect(steps.at(-1)!.phase).toBe('done');
		const rows = await db.prepare('SELECT * FROM job_state ORDER BY user_id').all<Record<string, unknown>>();
		expect(rows.results[0]).toMatchObject({ user_id: 9001, served_at: 's', enrich_done: 0, snap_day: '', unpriced_done: 0, stale_day: '2026-11-14', auth_failed_at: 'f' });
		// reset_at is the moment of the reset: a running tick that started earlier must not overwrite the flags
		expect(String(rows.results[0].reset_at)).toMatch(/^\d{4}-\d\d-\d\dT/);
		expect(Math.abs(Date.now() - Date.parse(String(rows.results[0].reset_at)))).toBeLessThan(60_000);
		expect(rows.results[1]).toMatchObject({ user_id: 9002, enrich_done: 1, snap_day: '2026-11-14', unpriced_done: 1, reset_at: '' });
	});

	it('reset_at is a fresh clock reading taken when the done batch is built, not the step-lock time', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const start = Date.now();
			const client = hooked((path) => {
				if (path.endsWith('/collection/value')) vi.setSystemTime(start + 5 * 60_000); // time passes while the value is fetched
			});
			const steps = await syncToDone(client);
			expect(steps.at(-1)!.phase).toBe('done');
			const row = await db.prepare('SELECT reset_at FROM job_state WHERE user_id = ?').bind(user.id).first<{ reset_at: string }>();
			expect(Date.parse(row!.reset_at)).toBeGreaterThanOrEqual(start + 5 * 60_000);
		} finally {
			vi.useRealTimers();
		}
	});

	it('reaching done creates the job_state row when there is none, and a step that is not the last leaves it alone', async () => {
		const first = await runSyncStep(db, mockClient(), user);
		expect(first.phase).not.toBe('done');
		expect(await n('SELECT COUNT(*) AS n FROM job_state')).toBe(0);
		await syncToDone(mockClient());
		expect(await db.prepare('SELECT enrich_done, unpriced_done, snap_day FROM job_state WHERE user_id = 9001').first()).toEqual({
			enrich_done: 0,
			unpriced_done: 0,
			snap_day: ''
		});
	});

	it('keeps one row per collection instance of the same release', async () => {
		await syncToDone(mockClient());
		const { results } = await db
			.prepare('SELECT instance_id FROM collection_items WHERE release_id = 500000 ORDER BY instance_id')
			.all<{ instance_id: number }>();
		expect(results.map((r) => r.instance_id)).toEqual([7000000, 7000149]);
		expect(await n('SELECT COUNT(*) AS n FROM releases WHERE id BETWEEN 500000 AND 500149')).toBe(149);
	});

	it('normalizes releases and writes search_text so accent-less search finds them', async () => {
		await syncToDone(mockClient());
		const find = async (q: string) => (await getCollection(db, user.id, { q })).items.map((i) => i.id);
		expect(await find('cancao do mar')).toEqual([500005]);
		expect(await find('bjork')).toEqual([500006]);
		expect(await find('nirvana')).toEqual([500003]);
		const { items } = await getCollection(db, user.id, { q: 'cancao' });
		expect(items[0]).toMatchObject({ title: 'Canção do Mar', artist: 'Zé Ramalho', format: expect.any(String) });
		const rows = await db
			.prepare('SELECT id, artist, year, thumb, master_id, label, format_text FROM releases WHERE id IN (500001, 500002, 500003, 500004)')
			.all<{ id: number; artist: string; year: number | null; thumb: string | null; master_id: number | null; label: string | null; format_text: string }>();
		const by = Object.fromEntries(rows.results.map((r) => [r.id, r]));
		expect(by[500001]).toMatchObject({ year: null, master_id: null });
		expect(by[500002].artist).toBe('Caetano Veloso, Gal Costa');
		expect(by[500003].artist).toBe('Nirvana');
		expect(by[500004].thumb).toBeNull();
		expect(by[500001].label).toMatch(/^Mock Label/);
		expect(by[500001].format_text).toMatch(/^(Vinyl|CD|Cassette)/);
	});

	it('syncs the wantlist with the item date_added', async () => {
		await syncToDone(mockClient());
		const wants = await getWants(db, user.id);
		expect(wants).toHaveLength(12);
		expect(wants.every((w) => /^\d{4}-\d\d-\d\dT/.test(w.dateAdded))).toBe(true);
	});
});

describe('upsert rules', () => {
	it('never overwrites country or enriched_at on a re-sync, but refreshes the rest', async () => {
		await syncToDone(mockClient());
		await db
			.prepare("UPDATE releases SET country = 'Brazil', enriched_at = '2026-01-01T00:00:00Z', title = 'Old title' WHERE id = 500010")
			.run();
		await syncToDone(mockClient());
		const r = await db
			.prepare('SELECT country, enriched_at, title, search_text FROM releases WHERE id = 500010')
			.first<{ country: string; enriched_at: string; title: string; search_text: string }>();
		expect(r!.country).toBe('Brazil');
		expect(r!.enriched_at).toBe('2026-01-01T00:00:00Z');
		expect(r!.title).not.toBe('Old title');
		expect(r!.search_text).toContain(r!.title.toLowerCase());
	});
});

describe('errors and resuming', () => {
	it('page 2 failing with 500 keeps phase and page, keeps page 1, and the next call resumes there', async () => {
		const client = hooked(failOnce(isCollectionPage(2), () => new DiscogsError(500, 'boom secret-text')));
		const first = await syncToDone(client);
		const failed = first.at(-1)!;
		expect(failed).toEqual({ phase: 'collection', page: 2, pages: 2, error: 'discogs_unavailable' });
		expect(JSON.stringify(failed)).not.toContain('secret-text');
		expect((await getShell(db, user.id)).counts).toMatchObject({ collection: 100 });
		expect(await getSyncState(db, user.id)).toMatchObject({ phase: 'collection', page: 2, error: 'discogs_unavailable' });
		const rest = await syncToDone(client);
		expect(rest[0]).toMatchObject({ phase: 'wants', error: null }); // page 2 retried and passed
		expect(rest.at(-1)).toMatchObject({ phase: 'done', error: null });
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 150, wants: 12 });
	});

	it.each([
		[new DiscogsError(429, 'x'), 'rate_limited'],
		[new DiscogsError(503, 'x'), 'discogs_unavailable'],
		[new DiscogsError(401, 'x'), 'unauthorized'],
		[new DiscogsError(404, 'x'), 'unknown'],
		[new TypeError('fetch failed'), 'rate_limited'] // a network error reaches the server as status 0
	])('maps %o to %s', async (err, code) => {
		const p = await runSyncStep(db, hooked(() => { throw err; }), user);
		expect(p).toEqual({ phase: 'folders', page: 1, pages: null, error: code });
		expect((await getSyncState(db, user.id))!.error).toBe(code);
	});

	it('clears the error on the next call', async () => {
		await runSyncStep(db, hooked(() => { throw new DiscogsError(429, 'x'); }), user);
		const p = await runSyncStep(db, mockClient(), user);
		expect(p).toEqual({ phase: 'collection', page: 1, pages: null, error: null });
	});

	it('a failure while writing is reported as unknown without raw text', async () => {
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/collection/folders')) data.folders = [{ id: 1, name: 'A', count: 1 }, { id: 1, name: 'dup', count: 1 }];
		});
		const p = await runSyncStep(db, client, user);
		expect(p.error).toBe('unknown');
		expect(await getFolders(db, user.id)).toEqual([]); // the batch rolled back
	});
});

describe('stale items', () => {
	it('removes an item that left Discogs only when its phase completes; an interrupted sync deletes nothing', async () => {
		await syncToDone(mockClient());
		const dropped = (path: string, data: any) => {
			if (path.endsWith('/collection/folders/0/releases')) {
				data.releases = data.releases.filter((i: any) => i.instance_id !== 7000005);
				data.pagination.items -= 1; // Discogs reports the new total on every page
			}
			if (path.endsWith('/wants')) {
				data.wants = data.wants.filter((i: any) => i.id !== 600003);
				data.pagination.items -= 1;
			}
		};
		const failPage2 = failOnce(isCollectionPage(2), () => new DiscogsError(500, 'x'));
		const client = hooked(failPage2, dropped);

		await runSyncStep(db, client, user); // folders
		await runSyncStep(db, client, user); // collection page 1, item already gone from Discogs
		expect(await n('SELECT COUNT(*) AS n FROM collection_items WHERE instance_id = 7000005')).toBe(1);
		const failed = await runSyncStep(db, client, user); // page 2 fails
		expect(failed.error).toBe('discogs_unavailable');
		expect(await n('SELECT COUNT(*) AS n FROM collection_items')).toBe(150);

		const last = await syncToDone(client);
		expect(last.at(-1)!.phase).toBe('done');
		expect(await n('SELECT COUNT(*) AS n FROM collection_items')).toBe(149);
		expect(await n('SELECT COUNT(*) AS n FROM collection_items WHERE instance_id = 7000005')).toBe(0);
		expect(await n('SELECT COUNT(*) AS n FROM wants')).toBe(11);
		expect(await n('SELECT COUNT(*) AS n FROM releases WHERE id = 500005')).toBe(1); // the release row is kept
	});
});

const POISON = { pagination: { page: 1 } }; // an unexpected 200 body

describe('validation before any write', () => {
	const seenZero = async () =>
		(await n('SELECT COUNT(*) AS n FROM collection_items WHERE seen = 0')) +
		(await n('SELECT COUNT(*) AS n FROM wants WHERE seen = 0'));
	beforeEach(async () => {
		await syncToDone(mockClient());
	});

	it.each([
		['an empty object', () => ({})],
		['no pagination', () => ({ releases: [] })],
		['no releases array', () => ({ pagination: { page: 1, pages: 2, items: 150 } })],
		['pages 0 with items', () => ({ pagination: { page: 1, pages: 0, items: 150 }, releases: [] })],
		['garbled pages', () => ({ pagination: { page: 1, pages: 'x', items: 150 }, releases: [] })],
		['a different page than requested', () => ({ pagination: { page: 2, pages: 2, items: 150 }, releases: [] })]
	])('collection page 1 with %s fails as unknown and keeps everything', async (_name, body) => {
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/collection/folders/0/releases')) {
				for (const k of Object.keys(data)) delete data[k];
				Object.assign(data, body());
			}
		});
		const steps = await syncToDone(client);
		expect(steps.at(-1)).toMatchObject({ phase: 'collection', page: 1, error: 'unknown' });
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 150, wants: 12 });
		expect(await seenZero()).toBe(0);
	});

	it('wants page 1 answering a bare pagination fails as unknown and keeps the wantlist', async () => {
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/wants')) {
				for (const k of Object.keys(data)) delete data[k];
				Object.assign(data, POISON);
			}
		});
		const steps = await syncToDone(client);
		expect(steps.at(-1)).toMatchObject({ phase: 'wants', page: 1, error: 'unknown' });
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 150, wants: 12 });
		expect(await seenZero()).toBe(0);
	});

	it('an item without ids fails the whole step and nothing is written', async () => {
		await db.prepare("UPDATE releases SET title = 'Untouched' WHERE id BETWEEN 500000 AND 500099").run();
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/collection/folders/0/releases') && data.pagination.page === 1)
				delete data.releases[3].instance_id;
		});
		const steps = await syncToDone(client);
		expect(steps.at(-1)).toMatchObject({ phase: 'collection', page: 1, error: 'unknown' });
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 150, wants: 12 });
		expect(await seenZero()).toBe(0);
		expect(await n("SELECT COUNT(*) AS n FROM releases WHERE title = 'Untouched'")).toBe(100);
	});

	it('a wantlist item without a release id fails the step', async () => {
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/wants')) delete data.wants[0].basic_information.id;
		});
		const steps = await syncToDone(client);
		expect(steps.at(-1)).toMatchObject({ phase: 'wants', error: 'unknown' });
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 150, wants: 12 });
	});

	it('a genuinely empty collection (items 0) removes every collection row', async () => {
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/collection/folders/0/releases')) {
				data.pagination = { page: 1, pages: 1, items: 0, per_page: 100, urls: {} };
				data.releases = [];
			}
		});
		const steps = await syncToDone(client);
		expect(steps.at(-1)!.phase).toBe('done');
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 0, wants: 12 });
	});
});

describe('sweep guard', () => {
	it('deletes nothing when the rows seen do not match pagination.items (items shifted between pages)', async () => {
		await syncToDone(mockClient());
		let firstPage: any[] = [];
		const client = hooked(undefined, (path, data) => {
			if (!path.endsWith('/collection/folders/0/releases')) return;
			// Page 1 returns A,B; page 2 returns B,C (B moved); Discogs says 4 items in total.
			data.pagination.items = 4;
			if (data.pagination.page === 1) {
				firstPage = data.releases.slice(0, 2);
				data.releases = firstPage;
			} else {
				data.releases = [firstPage[1], { ...data.releases[0] }];
			}
		});
		const steps = await syncToDone(client);
		expect(steps.at(-1)!.phase).toBe('done');
		expect((await getShell(db, user.id)).counts).toEqual({ collection: 150, wants: 12 });
	});

	it('an interrupted wants phase deletes nothing; the sweep happens when its last page lands', async () => {
		await syncToDone(mockClient());
		let rest: any[] = [];
		const split = (path: string, data: any, q?: Record<string, string | number>) => {
			if (!path.endsWith('/wants')) return;
			if (q!.page === 1) rest = data.wants.filter((i: any) => i.id !== 600003); // gone from Discogs
			data.pagination = { page: q!.page, pages: 2, items: rest.length, per_page: 6, urls: {} };
			data.wants = q!.page === 1 ? rest.slice(0, 6) : rest.slice(6);
		};
		const client = hooked(
			failOnce((p, q) => p.endsWith('/wants') && q?.page === 2, () => new DiscogsError(500, 'x')),
			split
		);
		const steps = await syncToDone(client);
		expect(steps.at(-1)).toMatchObject({ phase: 'wants', page: 2, error: 'discogs_unavailable' });
		expect(await n('SELECT COUNT(*) AS n FROM wants')).toBe(12);
		await syncToDone(client);
		expect(await n('SELECT COUNT(*) AS n FROM wants')).toBe(11);
		expect(await n('SELECT COUNT(*) AS n FROM wants WHERE release_id = 600003')).toBe(0);
	});
});

describe('stale resume', () => {
	const failedAtPage2 = async () => {
		const client = hooked(failOnce(isCollectionPage(2), () => new DiscogsError(500, 'x')));
		await syncToDone(client);
		expect((await getSyncState(db, user.id))!).toMatchObject({ phase: 'collection', page: 2 });
		return Date.now();
	};

	it('resumes the same page while the state is younger than 15 minutes', async () => {
		const t = await failedAtPage2();
		const p = await runSyncStep(db, mockClient(), user, t + 14 * 60_000);
		expect(p).toMatchObject({ phase: 'wants', error: null }); // page 2 done, not a restart
	});

	it('restarts from folders (fresh markers) when the state is older than 15 minutes', async () => {
		const t = await failedAtPage2();
		const p = await runSyncStep(db, mockClient(), user, t + 16 * 60_000);
		expect(p).toEqual({ phase: 'collection', page: 1, pages: null, error: null }); // folders step ran
	});
});

describe('lock fencing', () => {
	it('a step whose lock was taken over writes no state and does not release the newer lock', async () => {
		const stolen = new Date(Date.now() + 1000).toISOString();
		const client = hooked(async () => {
			await db
				.prepare("UPDATE sync_state SET locked_at = ?, phase = 'wants', page = 3, pages = 5 WHERE user_id = ?")
				.bind(stolen, user.id)
				.run();
		});
		await expect(runSyncStep(db, client, user)).rejects.toBeInstanceOf(SyncBusyError);
		const row = await db
			.prepare('SELECT phase, page, pages, error, locked_at FROM sync_state WHERE user_id = ?')
			.bind(user.id)
			.first();
		expect(row).toEqual({ phase: 'wants', page: 3, pages: 5, error: null, locked_at: stolen });
	});

	it('a late failure from a step that no longer matches does not write the error or release the newer lock either', async () => {
		const stolen = new Date(Date.now() + 1000).toISOString();
		const client = hooked(async () => {
			await db.prepare("UPDATE sync_state SET locked_at = ?, phase = 'wants', page = 2 WHERE user_id = ?").bind(stolen, user.id).run();
			throw new DiscogsError(500, 'x');
		});
		await expect(runSyncStep(db, client, user)).rejects.toBeInstanceOf(SyncBusyError);
		const row = await db.prepare('SELECT error, locked_at FROM sync_state WHERE user_id = ?').bind(user.id).first();
		expect(row).toEqual({ error: null, locked_at: stolen });
	});

	it('a step posted after the lock was released (another tab finished it) is refused', async () => {
		const next = await nextSyncRequests(db, user, plainSigner);
		if (next === 'busy') throw new Error('busy');
		const responses = [await answer(mockClient(), next.urls[0]), await answer(mockClient(), next.urls[1])];
		expect((await applySyncResponses(db, user, next, responses)).phase).toBe('collection');
		await expect(applySyncResponses(db, user, next, responses)).rejects.toBeInstanceOf(SyncBusyError);
	});
});

describe('statement budget', () => {
	it('a 100-item collection page issues at most 40 statements, each binding at most 100 parameters', async () => {
		await runSyncStep(db, mockClient(), user); // folders
		const binds: number[] = [];
		let prepares = 0;
		const counting = {
			prepare(sql: string) {
				prepares++;
				const real = db.prepare(sql);
				return new Proxy(real, {
					get(t, p) {
						if (p === 'bind')
							return (...a: unknown[]) => {
								binds.push(a.length);
								return t.bind(...a);
							};
						const v = (t as any)[p];
						return typeof v === 'function' ? v.bind(t) : v;
					}
				});
			},
			batch: (stmts: D1PreparedStatement[]) => db.batch(stmts)
		} as unknown as D1Database;
		const next = await nextSyncRequests(db, user, plainSigner);
		if (next === 'busy') throw new Error('busy');
		const responses = [await answer(mockClient(), next.urls[0])];
		const p = await applySyncResponses(counting, user, next, responses); // collection page 1: 100 items (a request of its own)
		expect(p).toMatchObject({ phase: 'collection', page: 2, error: null });
		expect(await n('SELECT COUNT(*) AS n FROM collection_items')).toBe(100);
		expect(prepares).toBeLessThanOrEqual(40);
		expect(Math.max(...binds)).toBeLessThanOrEqual(100);
	});
});

describe('concurrency guard', () => {
	it('refuses a second step while the lock is fresh and lets a stale lock through', async () => {
		await runSyncStep(db, mockClient(), user); // creates the row
		const now = new Date();
		await db.prepare('UPDATE sync_state SET locked_at = ? WHERE user_id = ?').bind(now.toISOString(), user.id).run();
		await expect(runSyncStep(db, mockClient(), user)).rejects.toBeInstanceOf(SyncBusyError);
		const stale = new Date(now.getTime() - 31_000).toISOString();
		await db.prepare('UPDATE sync_state SET locked_at = ? WHERE user_id = ?').bind(stale, user.id).run();
		expect((await runSyncStep(db, mockClient(), user)).phase).toBe('collection');
	});

	it('two simultaneous first steps: exactly one wins', async () => {
		const results = await Promise.allSettled([
			runSyncStep(db, mockClient(), user),
			runSyncStep(db, mockClient(), user)
		]);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
		expect(rejected.reason).toBeInstanceOf(SyncBusyError);
	});

	it('does not hold the lock after an error, so retrying right away works', async () => {
		await runSyncStep(db, hooked(() => { throw new DiscogsError(500, 'x'); }), user);
		await expect(runSyncStep(db, mockClient(), user)).resolves.toMatchObject({ error: null });
	});
});

describe('mock failure injection', () => {
	it('parses the spec and ignores it unless mock mode is on', () => {
		expect(parseMockFail('collection:2:500')).toEqual({ kind: 'collection', page: 2, status: 500 });
		expect(parseMockFail('wants:1:429')).toEqual({ kind: 'wants', page: 1, status: 429 });
		expect(parseMockFail('collection:2:200')).toBeUndefined();
		expect(parseMockFail('junk')).toBeUndefined();
		expect(forcedMockFail('1', 'collection:2:500')).toBeDefined();
		expect(forcedMockFail(undefined, 'collection:2:500')).toBeUndefined();
		expect(forcedMockFail('0', 'collection:2:500')).toBeUndefined();
	});

	it('makes only the chosen page fail', async () => {
		const f = createMockFetch(undefined, parseMockFail('collection:2:500'));
		const client = createDiscogsClient({ consumerKey: 'k', consumerSecret: 's', fetch: f });
		const path = '/users/mockuser/collection/folders/0/releases';
		await expect(client.get(path, { per_page: 100, page: 1 })).resolves.toBeTruthy();
		await expect(client.get(path, { per_page: 100, page: 2 })).rejects.toMatchObject({ status: 500 });
		await expect(client.get('/users/mockuser/wants', { per_page: 100, page: 1 })).resolves.toBeTruthy();
	});
});

describe('folder and value validation', () => {
	beforeEach(async () => {
		await syncToDone(mockClient());
	});

	it.each([
		['an empty object', () => ({})],
		['folders that is not an array', () => ({ folders: 'x' })]
	])('a folders body with %s fails as unknown and keeps the folders', async (_name, body) => {
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/collection/folders')) {
				for (const k of Object.keys(data)) delete data[k];
				Object.assign(data, body());
			}
		});
		const p = await runSyncStep(db, client, user, Date.now() + 20 * 60_000); // stale: restarts at folders
		expect(p).toMatchObject({ phase: 'folders', error: 'unknown' });
		expect(await getFolders(db, user.id)).toHaveLength(2);
	});

	it('a genuinely empty folders array is accepted', async () => {
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/collection/folders')) data.folders = [];
		});
		const p = await runSyncStep(db, client, user);
		expect(p).toMatchObject({ phase: 'collection', error: null });
		expect(await getFolders(db, user.id)).toEqual([]);
	});

	it.each([
		['an empty object', () => ({})],
		['one missing string', () => ({ minimum: 'a', median: 'b' })],
		['a number instead of a string', () => ({ minimum: 'a', median: 'b', maximum: 3 })]
	])('a value body with %s fails as unknown and keeps the stored value', async (_name, body) => {
		const before = await getCollectionValue(db, user.id);
		const client = hooked(undefined, (path, data) => {
			if (path.endsWith('/collection/value')) {
				for (const k of Object.keys(data)) delete data[k];
				Object.assign(data, body());
			}
		});
		let p = await runSyncStep(db, client, user);
		for (let i = 0; i < 6 && p.phase !== 'value'; i++) p = await runSyncStep(db, client, user); // now at the value step
		p = await runSyncStep(db, client, user);
		expect(p).toMatchObject({ phase: 'value', error: 'unknown' });
		expect(await getCollectionValue(db, user.id)).toEqual(before);
	});
});

describe('folders and value writes are fenced by the sync lock', () => {
	it('a folders step whose lock was taken over leaves the folders alone', async () => {
		await syncToDone(mockClient());
		await db.prepare("UPDATE sync_state SET phase = 'folders', page = 1, pages = NULL, locked_at = NULL WHERE user_id = ?").bind(user.id).run();
		const stolen = new Date(Date.now() + 1000).toISOString();
		const client = hooked(async () => {
			await db.prepare("UPDATE sync_state SET locked_at = ?, phase = 'wants' WHERE user_id = ?").bind(stolen, user.id).run();
		}, (path, data) => {
			if (path.endsWith('/collection/folders')) data.folders = [{ id: 77, name: 'Late', count: 1 }];
		});
		await expect(runSyncStep(db, client, user)).rejects.toBeInstanceOf(SyncBusyError);
		expect((await getFolders(db, user.id)).map((f) => f.name)).not.toContain('Late');
		expect(await getFolders(db, user.id)).toHaveLength(2);
	});

	it('a value step whose lock was taken over leaves value and last_sync_at alone', async () => {
		await syncToDone(mockClient());
		await db.prepare("UPDATE sync_state SET phase = 'value', page = 1, locked_at = NULL WHERE user_id = ?").bind(user.id).run();
		const before = await getCollectionValue(db, user.id);
		const stolen = new Date(Date.now() + 1000).toISOString();
		const client = hooked(async () => {
			await db.prepare("UPDATE sync_state SET locked_at = ?, phase = 'done' WHERE user_id = ?").bind(stolen, user.id).run();
		}, (path, data) => {
			if (path.endsWith('/collection/value')) Object.assign(data, { minimum: 'LATE', median: 'LATE', maximum: 'LATE' });
		});
		await expect(runSyncStep(db, client, user)).rejects.toBeInstanceOf(SyncBusyError);
		expect(await getCollectionValue(db, user.id)).toEqual(before);
	});
});

describe('a listing that shrank mid-sync', () => {
	it.each([
		['collection', isCollectionPage(2)],
		['wants', (p: string, q?: Record<string, string | number>) => p.endsWith('/wants') && q?.page === 2]
	])('a 404 on %s page 2 restarts from folders on the next step', async (phase, match) => {
		const client = hooked(failOnce(match, () => new DiscogsError(404, 'gone')), (path, data, q) => {
			if (phase === 'wants' && path.endsWith('/wants')) {
				const all = [...data.wants];
				data.pagination = { page: q!.page, pages: 2, items: 12, per_page: 6, urls: {} };
				data.wants = q!.page === 1 ? all.slice(0, 6) : all.slice(6);
			}
		});
		let p: SyncProgress = await runSyncStep(db, client, user);
		while (!(p.phase === phase && p.page === 2)) p = await runSyncStep(db, client, user);
		const after404 = await runSyncStep(db, client, user);
		expect(after404).toMatchObject({ phase: 'folders', page: 1, error: null });
		expect(await getSyncState(db, user.id)).toMatchObject({ phase: 'folders', page: 1 });
		const rest = await syncToDone(client);
		expect(rest.at(-1)).toMatchObject({ phase: 'done', error: null });
	});

	it('a 404 on page 1 stays an unknown error', async () => {
		const client = hooked(failOnce(isCollectionPage(1), () => new DiscogsError(404, 'x')));
		await runSyncStep(db, client, user);
		const p = await runSyncStep(db, client, user);
		expect(p).toEqual({ phase: 'collection', page: 1, pages: null, error: 'unknown' });
	});
});

describe('bounded restarts', () => {
	const restarts = async () =>
		(await db.prepare('SELECT restarts FROM sync_state WHERE user_id = ?').bind(user.id).first<{ restarts: number }>())!.restarts;
	const always404 = () => hooked((path, q) => {
		if (path.endsWith('/collection/folders/0/releases') && q?.page === 2) throw new DiscogsError(404, 'gone');
	});

	it('a page 2 that always 404s restarts twice, then fails as unknown and the loop stops', async () => {
		const client = always404();
		const seen: SyncProgress[] = [];
		for (let i = 0; i < 30; i++) {
			const p = await runSyncStep(db, client, user);
			seen.push(p);
			if (p.error) break;
		}
		const last = seen.at(-1)!;
		expect(last).toMatchObject({ phase: 'collection', page: 2, error: 'unknown' });
		expect(seen.filter((p) => p.phase === 'folders' && p.error === null)).toHaveLength(2); // the two restarts
		expect(await restarts()).toBe(2);
		expect(await getSyncState(db, user.id)).toMatchObject({ phase: 'collection', page: 2, error: 'unknown' });
	});

	it('a restart whose lock was taken over throws SyncBusyError', async () => {
		const stolen = new Date(Date.now() + 1000).toISOString();
		let hit = false;
		const client = hooked(async (path, q) => {
			if (path.endsWith('/collection/folders/0/releases') && q?.page === 2) {
				hit = true;
				await db.prepare('UPDATE sync_state SET locked_at = ?, page = 3 WHERE user_id = ?').bind(stolen, user.id).run();
				throw new DiscogsError(404, 'gone');
			}
		});
		let thrown: unknown;
		for (let i = 0; i < 6 && !thrown; i++) {
			try {
				await runSyncStep(db, client, user);
				expect(hit).toBe(false); // the step that hit the 404 must not return normally
			} catch (e) {
				thrown = e;
				expect(hit).toBe(true); // ...it is that very step that throws
			}
		}
		expect(thrown).toBeInstanceOf(SyncBusyError);
		expect(await restarts()).toBe(0);
		expect((await db.prepare('SELECT locked_at FROM sync_state WHERE user_id = ?').bind(user.id).first<{ locked_at: string }>())!.locked_at).toBe(stolen);
	});

	it('a later, normal sync starts with restarts = 0', async () => {
		const client = hooked(failOnce(isCollectionPage(2), () => new DiscogsError(404, 'gone')));
		let p: SyncProgress = await runSyncStep(db, client, user);
		for (let i = 0; i < 8 && (await restarts()) === 0; i++) p = await runSyncStep(db, client, user);
		expect(await restarts()).toBe(1);
		await syncToDone(client);
		expect(await restarts()).toBe(1); // kept until the next fresh sync
		await runSyncStep(db, mockClient(), user); // done -> a fresh sync
		expect(await restarts()).toBe(0);
	});
});

describe('currency refresh at sync start (M2)', () => {
	const currencyOf = async () => (await db.prepare('SELECT currency FROM users WHERE id = ?').bind(user.id).first<{ currency: string }>())!.currency;
	const setCurrency = (c: string) => db.prepare('UPDATE users SET currency = ? WHERE id = ?').bind(c, user.id).run();
	const profilePath = `/users/${user.username}`;

	it('a changed Discogs currency replaces the stored one at the start of the sync, once per sync', async () => {
		await setCurrency('EUR'); // stale: the profile says BRL
		const profileCalls: string[] = [];
		await syncToDone(hooked((p) => void (p === profilePath && profileCalls.push(p))));
		expect(await currencyOf()).toBe('BRL');
		expect(profileCalls).toHaveLength(1);
	});

	it('a currency change deletes that user prices, snapshots and backoff (and only theirs) in the same step', async () => {
		await setCurrency('EUR');
		await db.batch([
			db.prepare("INSERT INTO users (id, username, currency, created_at) VALUES (9002, 'other', 'EUR', '2026-01-01')"),
			...[user.id, 9002].flatMap((id) => [
				db.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 777, 12, 3, '2026-01-01T00:00:00Z')").bind(id),
				db.prepare("INSERT INTO price_snapshots (user_id, release_id, day, lowest_price, num_for_sale) VALUES (?, 777, '2026-01-01', 12, 3)").bind(id),
				db.prepare("INSERT INTO fetch_backoff (user_id, release_id, fail_count, retry_after) VALUES (?, 777, 1, '2026-01-01T00:00:00Z')").bind(id)
			])
		]);
		await runSyncStep(db, mockClient(), user);
		expect(await currencyOf()).toBe('BRL');
		for (const t of ['release_prices', 'price_snapshots', 'fetch_backoff']) {
			expect(await n(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ${user.id}`)).toBe(0);
			expect(await n(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = 9002`)).toBe(1);
		}
	});

	it('an unchanged currency keeps the prices', async () => {
		await db.prepare("INSERT INTO release_prices (user_id, release_id, lowest_price, num_for_sale, checked_at) VALUES (?, 777, 12, 3, '2026-01-01T00:00:00Z')").bind(user.id).run();
		await runSyncStep(db, mockClient(), user);
		expect(await n(`SELECT COUNT(*) AS n FROM release_prices WHERE user_id = ${user.id}`)).toBe(1);
	});

	it('a failing profile call never fails the sync and leaves the currency alone', async () => {
		await setCurrency('EUR');
		const steps = await syncToDone(hooked(failOnce((p) => p === profilePath, () => new DiscogsError(500, 'down'))));
		expect(steps.at(-1)).toMatchObject({ phase: 'done', error: null });
		expect(await currencyOf()).toBe('EUR');
	});

	it('an invalid currency in the profile is ignored', async () => {
		await setCurrency('EUR');
		await runSyncStep(db, hooked(undefined, (p, data) => { if (p === profilePath) data.curr_abbr = 'xx'; }), user);
		expect(await currencyOf()).toBe('EUR');
	});
});
