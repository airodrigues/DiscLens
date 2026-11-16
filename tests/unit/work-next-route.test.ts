import { beforeEach, describe, expect, it, vi } from 'vitest';

// The route only forwards `?tracks=1` as `withTracks`; the dependencies around it are replaced.
const nextWork = vi.hoisted(() => vi.fn(async () => ({ tasks: [], nextAt: '2026-11-14T13:00:00.000Z' })));
vi.mock('../../src/lib/server/work', () => ({ MAX_IDLE_MS: 3_600_000, nextWork }));
vi.mock('../../src/lib/server/db/users', () => ({ getUserWithToken: async () => ({ tokenEnc: null, reconnectNeeded: false }) }));
vi.mock('../../src/lib/server/discogs/mock', async (orig) => ({ ...(await orig<object>()), mockActive: () => true }));
vi.mock('../../src/lib/server/discogs/sign', () => ({ signUrl: async () => 'https://signed.test/x' }));

import { POST } from '../../src/routes/api/work/next/+server';

const call = (search: string) => {
	const url = new URL(`http://localhost:5173/disclens/api/work/next${search}`);
	return POST({
		locals: { user: { id: 1, username: 'u', currency: 'USD', locale: 'pt' } },
		cookies: { get: (n: string) => (n === 'dl_work' ? '1' : undefined) },
		request: new Request(url, { method: 'POST', headers: { origin: url.origin } }),
		url
	} as unknown as Parameters<typeof POST>[0]);
};

describe('POST /api/work/next', () => {
	beforeEach(() => nextWork.mockClear());
	it('passes withTracks = true for ?tracks=1', async () => {
		expect((await call('?tracks=1')).status).toBe(200);
		expect((nextWork.mock.calls[0] as unknown[])[5]).toBe(true);
	});
	it('passes withTracks = false without the flag or with another value', async () => {
		await call('');
		await call('?tracks=0');
		expect(nextWork.mock.calls.map((c) => (c as unknown[])[5])).toEqual([false, false]);
	});
});
