import { describe, expect, it } from 'vitest';
import { createSyncRunner, LOCK_KEY, newSyncState, syncLockReleased } from '../../src/lib/sync-core';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const DONE = { phase: 'done', page: 1, pages: null, error: null };
const memory = (init: Record<string, string> = {}) => {
	const m = new Map(Object.entries(init));
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

/**
 * `steps` are the answers of the server to the posted responses (one per step); `next` answers the request for the
 * step's URLs (default: one URL per step); `fetchDiscogs` answers each Discogs URL.
 */
function setup(
	steps: Array<() => Response | Promise<Response>>,
	storage: ReturnType<typeof memory> = memory(),
	now = () => 1_000_000,
	ownerId?: string,
	over: { next?: () => Response | Promise<Response>; fetchDiscogs?: (url: string) => Promise<{ status: number; body: unknown }>; onUnauthorized?: () => void; onReconnect?: () => void } = {}
) {
	const state = newSyncState();
	let calls = 0;
	let done = 0;
	const log: string[] = [];
	const posted: Array<{ step: unknown; responses: unknown }> = [];
	const runner = createSyncRunner(state, {
		next: async () => {
			log.push('next');
			return over.next ? over.next() : json(200, { phase: 'collection', page: calls + 1, token: `t${calls + 1}`, urls: [`u${calls + 1}`] });
		},
		fetchDiscogs: async (url) => {
			log.push(`fetch ${url}`);
			return over.fetchDiscogs ? over.fetchDiscogs(url) : { status: 200, body: { url } };
		},
		post: async (step, responses) => {
			log.push('post');
			posted.push({ step, responses });
			return steps[Math.min(calls++, steps.length - 1)]();
		},
		onUnauthorized: over.onUnauthorized ?? (() => {}),
		onReconnect: over.onReconnect,
		onDone: async () => void done++,
		storage,
		now,
		ownerId,
		sleep: async () => {}
	});
	return { state, runner, storage, calls: () => calls, done: () => done, log, posted };
}

describe('sync runner', () => {
	it('a second start while running returns the same promise and makes no extra requests', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const s = setup([async () => (await gate, json(200, DONE))]);
		const a = s.runner.start({ auto: true });
		const b = s.runner.start({ auto: false });
		expect(b).toBe(a);
		expect(s.state.status).toBe('running');
		release();
		await a;
		expect(s.calls()).toBe(1);
		expect(s.state.status).toBe('done');
		expect(s.done()).toBe(1);
		// once it ended, a new start is a new run
		expect(s.runner.start({ auto: true })).not.toBe(a);
	});

	it('loops steps until done and releases the lock', async () => {
		const s = setup([() => json(200, { phase: 'collection', page: 1, pages: 2, error: null }), () => json(200, DONE)]);
		await s.runner.start({ auto: false });
		expect(s.calls()).toBe(2);
		expect(s.state.barMax).toBe(100);
		expect(s.storage.m.has(LOCK_KEY)).toBe(false);
	});

	it('an automatic run stays out when another tab holds a fresh lock; a stale lock (2 min) does not block', async () => {
		const held = setup([() => json(200, DONE)], memory({ [LOCK_KEY]: String(1_000_000 - 30_000) }));
		await held.runner.start({ auto: true });
		expect(held.calls()).toBe(0);
		const stale = setup([() => json(200, DONE)], memory({ [LOCK_KEY]: String(1_000_000 - 121_000) }));
		await stale.runner.start({ auto: true });
		expect(stale.calls()).toBe(1);
	});

	it("tab B's release does not drop tab A's lock; only the owner removes it", async () => {
		const storage = memory();
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const a = setup([async () => (await gate, json(200, DONE))], storage, () => 1_000_000, 'tab-a');
		const runA = a.runner.start({ auto: false });
		await Promise.resolve();
		const lockA = storage.m.get(LOCK_KEY);
		expect(lockA).toBeTruthy();
		// B is a manual run: it waits out the lock window, then goes ahead (the server step lock still serializes it).
		const b = setup([() => json(200, DONE)], storage, () => 1_000_000, 'tab-b');
		await b.runner.start({ auto: false });
		expect(b.calls()).toBe(1);
		expect(storage.m.get(LOCK_KEY)).toBe(lockA);
		release();
		await runA;
		expect(storage.m.has(LOCK_KEY)).toBe(false);
	});

	it('works with a storage that throws', async () => {
		const boom = () => {
			throw new Error('blocked');
		};
		const s = setup([() => json(200, DONE)], { getItem: boom, setItem: boom, removeItem: boom } as never);
		await s.runner.start({ auto: true });
		expect(s.state.status).toBe('done');
	});

	it('a step error ends in the error state without looping', async () => {
		const s = setup([() => json(500, {})]);
		await s.runner.start({ auto: true });
		expect(s.calls()).toBe(1);
		expect(s.state).toMatchObject({ status: 'error', errorCode: 'unknown' });
	});

	it('no_token ends quietly as idle', async () => {
		const s = setup([], memory(), () => 1_000_000, undefined, { next: () => json(409, { error: 'no_token' }) });
		await s.runner.start({ auto: true });
		expect(s.state).toMatchObject({ status: 'idle', noToken: true });
		expect(s.log).toEqual(['next']);
	});

	it('per step: next, then every Discogs URL, then post with the step and the answers; stops at done', async () => {
		const s = setup(
			[() => json(200, { phase: 'wants', page: 1, pages: null, error: null }), () => json(200, DONE)],
			memory(),
			() => 1_000_000,
			undefined,
			{ next: undefined }
		);
		await s.runner.start({ auto: false });
		expect(s.log).toEqual(['next', 'fetch u1', 'post', 'next', 'fetch u2', 'post']);
		expect(s.posted[0]).toEqual({ step: { phase: 'collection', page: 1, token: 't1' }, responses: [{ status: 200, body: { url: 'u1' } }] });
		expect(s.state.status).toBe('done');
	});

	it('the folders step posts both answers in order', async () => {
		const s = setup([() => json(200, DONE)], memory(), () => 1_000_000, undefined, {
			next: () => json(200, { phase: 'folders', page: 1, token: 'tf', urls: ['profile', 'folders'] })
		});
		await s.runner.start({ auto: false });
		expect(s.log).toEqual(['next', 'fetch profile', 'fetch folders', 'post']);
		expect((s.posted[0].responses as unknown[]).length).toBe(2);
	});

	it('a rejected Discogs fetch is posted as status 0 and the error shows', async () => {
		const s = setup([() => json(200, { phase: 'collection', page: 2, pages: 2, error: 'rate_limited' })], memory(), () => 1_000_000, undefined, {
			fetchDiscogs: async () => ({ status: 0, body: null })
		});
		await s.runner.start({ auto: false });
		expect(s.posted[0].responses).toEqual([{ status: 0, body: null }]);
		expect(s.state).toMatchObject({ status: 'error', errorCode: 'rate_limited' });
		expect(s.state.progress).toMatchObject({ phase: 'collection', page: 2 });
	});

	it('a 401 from the server, on next or on post, ends the session handling', async () => {
		let out = 0;
		const onPost = setup([() => json(401, { error: 'unauthorized' })], memory(), () => 1_000_000, undefined, { onUnauthorized: () => void out++ });
		await onPost.runner.start({ auto: true });
		const onNext = setup([], memory(), () => 1_000_000, undefined, { next: () => json(401, {}), onUnauthorized: () => void out++ });
		await onNext.runner.start({ auto: true });
		expect(out).toBe(2);
		expect(onNext.log).toEqual(['next']);
	});

	it('a 403 reconnect_needed (on next or on post) stops the sync without a logout and asks the app to show the reconnect line', async () => {
		let reconnect = 0;
		let out = 0;
		const onPost = setup([() => json(403, { error: 'reconnect_needed' })], memory(), () => 1_000_000, undefined, { onReconnect: () => void reconnect++, onUnauthorized: () => void out++ });
		await onPost.runner.start({ auto: false });
		expect(onPost.state.status).toBe('idle');
		const onNext = setup([], memory(), () => 1_000_000, undefined, { next: () => json(403, { error: 'reconnect_needed' }), onReconnect: () => void reconnect++, onUnauthorized: () => void out++ });
		await onNext.runner.start({ auto: true });
		expect([reconnect, out]).toEqual([2, 0]);
		expect(onNext.log).toEqual(['next']);
	});

	it('a busy answer waits and asks again', async () => {
		let n = 0;
		const s = setup([() => json(200, DONE)], memory(), () => 1_000_000, undefined, {
			next: () => (n++ < 2 ? json(409, { error: 'busy' }) : json(200, { phase: 'value', page: 1, urls: ['u'] }))
		});
		await s.runner.start({ auto: true });
		expect(s.log.filter((l) => l === 'next')).toHaveLength(3);
		expect(s.state.status).toBe('done');
	});
});

describe('syncLockReleased (wakes the work loop of another tab)', () => {
	it('is true when the sync lock was removed or storage cleared, false for anything else', () => {
		expect(syncLockReleased({ key: LOCK_KEY, newValue: null })).toBe(true);
		expect(syncLockReleased({ key: null, newValue: null })).toBe(true);
		expect(syncLockReleased({ key: LOCK_KEY, newValue: 'tab|1' })).toBe(false);
		expect(syncLockReleased({ key: 'dl_work_lock', newValue: null })).toBe(false);
	});
});
