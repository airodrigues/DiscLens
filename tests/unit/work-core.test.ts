import { describe, expect, it } from 'vitest';
import { createWorker, slimBody, type WorkerTask } from '../../src/lib/work-core';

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

function setup(opts: { batches: WorkerTask[][]; fetchFn?: (url: string, at: number) => { status: number; body: unknown }; canRun?: () => boolean; doneResult?: 'ok' | 'unauthorized' | 'reconnect' | 'error'; nextAtIso?: string }) {
	const c = clock();
	const fetches: number[] = [];
	const urls: string[] = [];
	const dones: unknown[][] = [];
	const nextAt: number[] = [];
	let unauthorized = 0;
	let reconnect = 0;
	let applied = 0;
	let i = 0;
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
		canRun: opts.canRun ?? (() => true),
		onUnauthorized: () => void unauthorized++,
		onReconnect: () => void reconnect++,
		onApplied: () => void applied++,
		now: c.now,
		sleep: c.sleep
	});
	return { worker, c, fetches, urls, dones, nextAt, state: () => ({ unauthorized, reconnect, applied }) };
}

describe('createWorker', () => {
	it('fetches each task, reports the results in one done call, and signals applied', async () => {
		const s = setup({ batches: [[task(1), task(2)]] });
		await s.worker.start();
		expect(s.urls).toEqual(['https://x/1', 'https://x/2']);
		expect(s.dones).toHaveLength(1);
		expect(s.dones[0]).toEqual([
			{ kind: 'price', releaseId: 1, status: 200, body: { id: 1 }, currency: 'BRL' },
			{ kind: 'price', releaseId: 2, status: 200, body: { id: 2 }, currency: 'BRL' }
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
	it('a network failure (status 0) pauses 60 s with no fetch, drops the unreported results, and asks again', async () => {
		let n = 0;
		const s = setup({
			batches: [[task(1), task(2), task(3)], [task(2)]],
			fetchFn: (url) => (++n === 2 ? { status: 0, body: null } : good(url))
		});
		await s.worker.start();
		// task 1 ok, task 2 failed (3 never fetched), then the retry batch fetches 2 again, no sooner than 60 s later.
		expect(s.urls).toEqual(['https://x/1', 'https://x/2', 'https://x/2']);
		expect(s.fetches[2] - s.fetches[1]).toBeGreaterThanOrEqual(60_000);
		expect(s.dones[0]).toEqual([{ kind: 'price', releaseId: 1, status: 200, body: { id: 1 }, currency: 'BRL' }]);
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

describe('slimBody', () => {
	it('keeps only the fields the server stores, and nulls anything that is not an object', () => {
		const big = { id: 7, country: 'Brazil', lowest_price: 3.5, num_for_sale: 2, tracklist: new Array(500).fill('x'), notes: 'y'.repeat(50_000) };
		expect(slimBody(big)).toEqual({ id: 7, country: 'Brazil', lowest_price: 3.5, num_for_sale: 2 });
		expect(Object.keys(slimBody(big) as object).sort()).toEqual(['country', 'id', 'lowest_price', 'num_for_sale']);
		expect(slimBody('html')).toBeNull();
		expect(slimBody(null)).toBeNull();
		expect(slimBody([1])).toBeNull();
	});
});
