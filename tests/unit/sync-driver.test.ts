import { describe, expect, it } from 'vitest';
import { createSyncRunner, LOCK_KEY, newSyncState } from '../../src/lib/sync-core';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const DONE = { phase: 'done', page: 1, pages: null, error: null };
const memory = (init: Record<string, string> = {}) => {
	const m = new Map(Object.entries(init));
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

function setup(steps: Array<() => Response | Promise<Response>>, storage: ReturnType<typeof memory> = memory(), now = () => 1_000_000, ownerId?: string) {
	const state = newSyncState();
	let calls = 0;
	let done = 0;
	const runner = createSyncRunner(state, {
		step: async () => steps[Math.min(calls++, steps.length - 1)](),
		onUnauthorized: () => {},
		onDone: async () => void done++,
		storage,
		now,
		ownerId,
		sleep: async () => {}
	});
	return { state, runner, storage, calls: () => calls, done: () => done };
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
		const s = setup([() => json(409, { error: 'no_token' })]);
		await s.runner.start({ auto: true });
		expect(s.state).toMatchObject({ status: 'idle', noToken: true });
	});
});
