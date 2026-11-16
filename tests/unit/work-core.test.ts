import { describe, expect, it } from 'vitest';
import { createQuietGate, createWorker, MAX_TAB_CALLS_PER_MINUTE, QUIET_AFTER_SYNC_MS, slimBody, type WorkerTask } from '../../src/lib/work-core';

/** A fake clock: sleeping advances it, nothing really waits. */
function clock() {
	let t = 1_000_000;
	return { now: () => t, sleep: async (ms: number) => {
			t += ms;
			await new Promise((r) => setTimeout(r, 0)); // yield a macrotask so an idle poll never starves the test
		}, advance: (ms: number) => void (t += ms) };
}
const task = (id: number): WorkerTask => ({ kind: 'price', releaseId: id, url: `https://x/${id}`, currency: 'BRL' });
const good = (url: string) => ({ status: 200, body: { id: Number(url.split('/').pop()) } });

function setup(opts: { batches: WorkerTask[][]; fetchFn?: (url: string, at: number) => { status: number; body: unknown }; canRun?: () => boolean; doneResult?: 'ok' | 'unauthorized' | 'reconnect' | 'error'; nextAtIso?: string; external?: number[]; identity?: (n: number) => { status: number; body?: unknown; probeOk?: boolean } }) {
	const c = clock();
	const fetches: number[] = [];
	const urls: string[] = [];
	const dones: unknown[][] = [];
	const nextAt: number[] = [];
	let unauthorized = 0;
	let reconnect = 0;
	let applied = 0;
	let i = 0;
	const identityAt: number[] = [];
	const worker = createWorker({
		next: async () => {
			nextAt.push(c.now());
			if (i >= opts.batches.length) {
				worker.stop();
				return { tasks: [] };
			}
			return { tasks: opts.batches[i++], nextAt: opts.nextAtIso };
		},
		fetchDiscogs: async (url) => {
			fetches.push(c.now());
			urls.push(url);
			return (opts.fetchFn ?? good)(url, c.now());
		},
		done: async (results) => {
			dones.push(results);
			return opts.doneResult ?? 'ok';
		},
		checkIdentity: opts.identity ? async () => { identityAt.push(c.now()); const r = opts.identity!(identityAt.length); return { body: null, ...r }; } : undefined,
		canRun: opts.canRun ?? (() => true),
		// The tab's shared log: calls other parts of the tab made plus the worker's own.
		tabCalls: () => [...(opts.external ?? []), ...fetches].filter((x) => x > c.now() - 60_000).length,
		onUnauthorized: () => void unauthorized++,
		onReconnect: () => void reconnect++,
		onApplied: () => void applied++,
		now: c.now,
		sleep: c.sleep
	});
	return { worker, c, fetches, urls, dones, nextAt, identityAt, state: () => ({ unauthorized, reconnect, applied }) };
}

describe('createWorker', () => {
	it('fetches each task, reports the results in one done call, and signals applied', async () => {
		const s = setup({ batches: [[task(1), task(2)]] });
		await s.worker.start();
		expect(s.urls).toEqual(['https://x/1', 'https://x/2']);
		expect(s.dones).toHaveLength(1);
		expect(s.dones[0]).toEqual([
			{ kind: 'price', releaseId: 1, status: 200, body: { id: 1, tracks: '' }, currency: 'BRL' },
			{ kind: 'price', releaseId: 2, status: 200, body: { id: 2, tracks: '' }, currency: 'BRL' }
		]);
		expect(s.state().applied).toBe(1);
	});
	it('uses up to 50 fetches in any rolling 60 s and never more', async () => {
		const batches = Array.from({ length: 30 }, (_, b) => Array.from({ length: 5 }, (_, k) => task(b * 5 + k + 1))); // 150 tasks
		const s = setup({ batches });
		await s.worker.start();
		expect(s.fetches).toHaveLength(150);
		for (const t of s.fetches) expect(s.fetches.filter((x) => x >= t && x < t + 60_000).length).toBeLessThanOrEqual(50);
		// The first 50 go out within the first minute (a 33-record collection is done in under a minute)...
		expect(s.fetches[49] - s.fetches[0]).toBeLessThan(60_000);
		// ...and 150 calls cannot fit in under two minutes at 50 per minute.
		expect(s.fetches[149] - s.fetches[0]).toBeGreaterThanOrEqual(120_000);
	});
	it('a network failure (status 0) pauses 60 s with no fetch, drops the unreported results, and skips the failed release afterwards', async () => {
		let n = 0;
		const s = setup({
			batches: [[task(1), task(2), task(3)], [task(2), task(3)]],
			fetchFn: (url) => (++n === 2 ? { status: 0, body: null } : good(url))
		});
		await s.worker.start();
		// task 1 ok, task 2 failed (3 never fetched); the server hands 2 out first again, but it is skipped: only 3 is fetched, no sooner than 60 s later.
		expect(s.urls).toEqual(['https://x/1', 'https://x/2', 'https://x/3']);
		expect(s.fetches[2] - s.fetches[1]).toBeGreaterThanOrEqual(60_000);
		expect(s.dones[0]).toEqual([{ kind: 'price', releaseId: 1, status: 200, body: { id: 1, tracks: '' }, currency: 'BRL' }]);
	});
	it('a batch of nothing but skipped releases waits 60 s instead of spinning', async () => {
		let n = 0;
		const s = setup({
			batches: [[task(2)], [task(2)], [task(2)]],
			fetchFn: (url) => (++n === 1 ? { status: 0, body: null } : good(url))
		});
		await s.worker.start();
		expect(s.nextAt).toHaveLength(4);
		expect(s.nextAt[1] - s.nextAt[0]).toBeGreaterThanOrEqual(60_000);
		expect(s.nextAt[2] - s.nextAt[1]).toBeGreaterThanOrEqual(60_000);
		// Both later asks fall inside the ten-minute skip: nothing is fetched again.
		expect(s.urls).toEqual(['https://x/2']);
	});
	it('an empty next idles 5 minutes before asking again', async () => {
		const c = clock();
		const asks: number[] = [];
		const worker = createWorker({
			next: async () => {
				asks.push(c.now());
				if (asks.length === 2) worker.stop();
				return { tasks: [] };
			},
			fetchDiscogs: async () => ({ status: 200, body: null }),
			done: async () => 'ok',
			canRun: () => true,
			now: c.now,
			sleep: c.sleep
		});
		await worker.start();
		expect(asks).toHaveLength(2);
		expect(asks[1] - asks[0]).toBeGreaterThanOrEqual(300_000);
	});
	it('sleeps until the server nextAt, within 5 minutes and one hour', async () => {
		const c = clock();
		const asks: number[] = [];
		const nextAts = [c.now() + 20 * 60_000, c.now() + 30_000, c.now() + 5 * 3_600_000];
		const worker = createWorker({
			next: async () => {
				asks.push(c.now());
				if (asks.length === 4) worker.stop();
				return { tasks: [], nextAt: new Date(nextAts[asks.length - 1] ?? 0).toISOString() };
			},
			fetchDiscogs: async () => ({ status: 200, body: null }),
			done: async () => 'ok',
			canRun: () => true,
			now: c.now,
			sleep: c.sleep
		});
		await worker.start();
		expect(asks.slice(1).map((t, i) => t - asks[i])).toEqual([20 * 60_000, 5 * 60_000, 60 * 60_000]);
	});
	it('does nothing while canRun() is false (hidden tab, offline, sync running) and resumes when it turns true', async () => {
		let allowed = false;
		const s = setup({ batches: [[task(1)]], canRun: () => allowed });
		const running = s.worker.start();
		await new Promise((r) => setTimeout(r, 0));
		for (let k = 0; k < 5; k++) await new Promise((r) => setTimeout(r, 0));
		expect(s.nextAt).toHaveLength(0);
		expect(s.urls).toHaveLength(0);
		allowed = true;
		await running;
		expect(s.urls).toEqual(['https://x/1']);
	});
	it('stops fetching in the middle of a batch when canRun() turns false, and still reports what it has', async () => {
		let allowed = true;
		const s = setup({
			batches: [[task(1), task(2), task(3)]],
			canRun: () => allowed,
			fetchFn: (url) => {
				allowed = false; // e.g. the tab got hidden after the first call
				return good(url);
			}
		});
		const running = s.worker.start();
		await new Promise((r) => setTimeout(r, 0));
		s.worker.stop();
		await running;
		expect(s.urls).toEqual(['https://x/1']);
		expect(s.dones[0]).toHaveLength(1);
	});
	it('a 401 is reported to the server, ends the worker and signals a reconnect (not a logout)', async () => {
		const s = setup({ batches: [[task(1), task(2)], [task(3)]], fetchFn: () => ({ status: 401, body: null }), doneResult: 'reconnect' });
		await s.worker.start();
		expect(s.urls).toEqual(['https://x/1']);
		expect((s.dones[0] as Array<{ status: number }>)[0].status).toBe(401);
		expect(s.state()).toMatchObject({ reconnect: 1, unauthorized: 0 });
		expect(s.nextAt).toHaveLength(1);
	});
	it('a server that says there is no session any more ends the worker and signals unauthorized', async () => {
		const s = setup({ batches: [[task(1)], [task(2)]], doneResult: 'unauthorized' });
		await s.worker.start();
		expect(s.state()).toMatchObject({ reconnect: 0, unauthorized: 1 });
		expect(s.nextAt).toHaveLength(1);
	});
	it('a done failure pauses 60 s before asking again', async () => {
		const s = setup({ batches: [[task(1)], [task(1)]], doneResult: 'error' });
		await s.worker.start();
		expect(s.nextAt[1] - s.nextAt[0]).toBeGreaterThanOrEqual(60_000);
	});
});

describe('a revoked token across rounds', () => {
	const failing = (_url: string) => ({ status: 0, body: null, probeOk: true });
	it('one broken release never flags the account', async () => {
		const s = setup({ batches: [[task(1)], [task(1)], [task(2)]], fetchFn: (u) => (u.endsWith('/1') ? failing(u) : good(u)), identity: () => ({ status: 401 }) });
		await s.worker.start();
		expect(s.identityAt).toHaveLength(0);
		expect(s.state().reconnect).toBe(0);
	});
	it('three probe-confirmed failing rounds lead to an identity check; failing twice 60 s apart flags the account (401 posted once)', async () => {
		const s = setup({ batches: [[task(1)], [task(2)], [task(3)], [task(4)]], fetchFn: failing, identity: (n) => ({ status: n === 1 ? 0 : 401, probeOk: true }) });
		await s.worker.start();
		expect(s.urls).toEqual(['https://x/1', 'https://x/2', 'https://x/3']);
		expect(s.identityAt).toHaveLength(2);
		expect(s.identityAt[1] - s.identityAt[0]).toBeGreaterThanOrEqual(60_000);
		expect(s.dones.at(-1)).toEqual([{ kind: 'enrich', releaseId: 0, status: 401, body: null, currency: 'XXX' }]);
		expect(s.state().reconnect).toBe(1);
	});
	it('a successful identity check resets the counter and the worker goes on', async () => {
		const s = setup({ batches: [[task(1)], [task(2)], [task(3)], [task(4)]], fetchFn: (u) => (u.endsWith('/4') ? good(u) : failing(u)), identity: () => ({ status: 200 }) });
		await s.worker.start();
		expect(s.identityAt).toHaveLength(1);
		expect(s.urls).toContain('https://x/4');
		expect(s.state().reconnect).toBe(0);
	});
	it('a success between failures resets the counter', async () => {
		const s = setup({ batches: [[task(1)], [task(2)], [task(5)], [task(3)], [task(4)]], fetchFn: (u) => (u.endsWith('/5') ? good(u) : failing(u)), identity: () => ({ status: 401 }) });
		await s.worker.start();
		expect(s.identityAt).toHaveLength(0);
	});
	it('failures without a healthy probe (offline, rate limit of the root) do not count', async () => {
		const s = setup({ batches: [[task(1)], [task(2)], [task(3)], [task(4)]], fetchFn: () => ({ status: 0, body: null }), identity: () => ({ status: 401 }) });
		await s.worker.start();
		expect(s.identityAt).toHaveLength(0);
	});
});

describe('the tab-wide budget', () => {
	it('leaves room for calls the sync and the Garimpo made: with 20 logged in the last minute the worker issues at most 30 more in that minute', async () => {
		const batches = Array.from({ length: 30 }, (_, b) => Array.from({ length: 5 }, (_, k) => task(b * 5 + k + 1)));
		const c0 = 1_000_000; // the fake clock starts here
		const external = Array.from({ length: 20 }, (_, i) => c0 - 1_000 + i * 10); // 20 calls just before the worker starts
		const s = setup({ batches, external });
		await s.worker.start();
		expect(s.fetches.filter((t) => t < c0 - 1_000 + 60_000).length).toBeLessThanOrEqual(30);
		for (const t of s.fetches) {
			const total = [...external, ...s.fetches].filter((x) => x > t - 60_000 && x <= t).length;
			expect(total).toBeLessThanOrEqual(MAX_TAB_CALLS_PER_MINUTE);
		}
		expect(s.fetches).toHaveLength(150);
	});
});

describe('createQuietGate', () => {
	it('stays closed for 60 s after a sync ends', () => {
		let t = 5_000;
		const gate = createQuietGate(() => t);
		expect(gate.open()).toBe(true);
		gate.syncEnded();
		expect(gate.open()).toBe(false);
		t += QUIET_AFTER_SYNC_MS - 1;
		expect(gate.open()).toBe(false);
		t += 1;
		expect(gate.open()).toBe(true);
	});
	it('is closed while the Garimpo is the open screen and reopens when the person leaves it', () => {
		const gate = createQuietGate(() => 0);
		gate.setPaused(true);
		expect(gate.open()).toBe(false);
		gate.setPaused(false);
		expect(gate.open()).toBe(true);
	});
});

describe('slimBody', () => {
	it('keeps only the fields the server stores, and nulls anything that is not an object', () => {
		const big = { id: 7, country: 'Brazil', lowest_price: 3.5, num_for_sale: 2, tracklist: new Array(500).fill('x'), notes: 'y'.repeat(50_000) };
		expect(slimBody(big)).toEqual({ id: 7, country: 'Brazil', lowest_price: 3.5, num_for_sale: 2, tracks: '' });
		expect(Object.keys(slimBody(big) as object).sort()).toEqual(['country', 'id', 'lowest_price', 'num_for_sale', 'tracks']);
		expect(slimBody('html')).toBeNull();
		expect(slimBody(null)).toBeNull();
		expect(slimBody([1])).toBeNull();
	});
	it('always carries tracks as a string, never the tracklist', () => {
		const withList = slimBody({ id: 1, tracklist: [{ type_: 'track', title: 'Águas' }] }) as Record<string, unknown>;
		expect(withList.tracks).toBe('aguas');
		expect('tracklist' in withList).toBe(false);
		expect((slimBody({ id: 1 }) as Record<string, unknown>).tracks).toBe('');
		expect((slimBody({ id: 1, tracklist: 'x' }) as Record<string, unknown>).tracks).toBe('');
	});
});
