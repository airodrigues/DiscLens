import { beforeEach, describe, expect, it, vi } from 'vitest';
import { discogsCallsInLastMinute, fetchDiscogs, waitForRoom, resetAuthSuspicion, resetDiscogsCalls } from '../../src/lib/discogs-fetch';

const reply = (status: number, body: string) => new Response(body, { status });
const setOnline = (v: boolean) => vi.stubGlobal('navigator', { onLine: v });

describe('fetchDiscogs', () => {
	it('returns the status and the parsed JSON of a resolved response', async () => {
		const f = vi.fn(async () => reply(200, '{"id":7}')) as unknown as typeof fetch;
		expect(await fetchDiscogs('https://api.discogs.com/releases/7?x=1', { fetchImpl: f })).toEqual({ status: 200, body: { id: 7 } });
		expect(f).toHaveBeenCalledTimes(1);
	});
	it('returns the real status of an error that carries CORS headers (404), with a null body when not JSON', async () => {
		const f = vi.fn(async () => reply(404, 'nope')) as unknown as typeof fetch;
		expect(await fetchDiscogs('https://api.discogs.com/releases/7', { fetchImpl: f })).toEqual({ status: 404, body: null });
	});
	it('returns text for the /oauth/ token endpoints', async () => {
		const f = vi.fn(async () => reply(200, 'oauth_token=a&oauth_token_secret=b')) as unknown as typeof fetch;
		const r = await fetchDiscogs('https://api.discogs.com/oauth/request_token?x=1', { fetchImpl: f });
		expect(r).toEqual({ status: 200, body: 'oauth_token=a&oauth_token_secret=b' });
	});
	it('parses /oauth/identity as JSON (only the two token endpoints answer text)', async () => {
		const f = vi.fn(async () => reply(200, '{"id":1,"username":"x"}')) as unknown as typeof fetch;
		expect(await fetchDiscogs('https://api.discogs.com/oauth/identity?x=1', { fetchImpl: f })).toEqual({ status: 200, body: { id: 1, username: 'x' } });
	});
	beforeEach(() => {
		resetAuthSuspicion();
		resetDiscogsCalls();
	});
	const failingCall = (seen: string[] = []) =>
		(async (url: string) => {
			seen.push(url);
			if (url.includes('oauth_signature')) throw new TypeError('Failed to fetch');
			return reply(200, '{"hello":"x"}');
		}) as unknown as typeof fetch;
	it('online, ONE rejected call with a healthy public probe is status 0 (could be a 429), not a bad token', async () => {
		setOnline(true);
		const seen: string[] = [];
		const r = await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=s', { fetchImpl: failingCall(seen) });
		expect(r).toEqual({ status: 0, body: null, probeOk: true });
		expect(seen).toEqual(['https://api.discogs.com/releases/7?oauth_signature=s', 'https://api.discogs.com/']);
		vi.unstubAllGlobals();
	});
	it('the same path failing again at least 60 s after the first suspicion is status 401; oauth params do not matter', async () => {
		setOnline(true);
		const f = failingCall();
		let t = 1_000_000;
		const now = () => t;
		expect((await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f, now })).status).toBe(0);
		t += 60_000;
		expect((await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=b&oauth_nonce=n', { fetchImpl: f, now })).status).toBe(401);
		vi.unstubAllGlobals();
	});
	it('a second failure of the same path less than 60 s later is still only status 0 (and does not restart the clock)', async () => {
		setOnline(true);
		const f = failingCall();
		let t = 1_000_000;
		const now = () => t;
		await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f, now });
		t += 59_000;
		expect((await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=b', { fetchImpl: f, now })).status).toBe(0);
		t += 1_000; // 60 s after the FIRST suspicion
		expect((await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=c', { fetchImpl: f, now })).status).toBe(401);
		vi.unstubAllGlobals();
	});
	it('with strikes: 3 (the background worker) it takes three failures at least 60 s apart', async () => {
		setOnline(true);
		const f = failingCall();
		let t = 1_000_000;
		const now = () => t;
		const go = () => fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f, now, strikes: 3 });
		expect((await go()).status).toBe(0);
		t += 61_000;
		expect((await go()).status).toBe(0);
		t += 10_000;
		expect((await go()).status).toBe(0);
		t += 51_000;
		expect((await go()).status).toBe(401);
		vi.unstubAllGlobals();
	});
	it('a suspicion older than five minutes is forgotten', async () => {
		setOnline(true);
		const f = failingCall();
		let t = 1_000_000;
		const now = () => t;
		await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f, now });
		t += 6 * 60_000;
		expect((await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f, now })).status).toBe(0);
		vi.unstubAllGlobals();
	});
	it('searches with different terms do not share a suspicion (the query counts, the oauth params do not)', async () => {
		setOnline(true);
		const f = failingCall();
		let t = 1_000_000;
		const now = () => t;
		await fetchDiscogs('https://api.discogs.com/database/search?q=abba&oauth_signature=a', { fetchImpl: f, now });
		t += 61_000;
		expect((await fetchDiscogs('https://api.discogs.com/database/search?q=queen&oauth_signature=b', { fetchImpl: f, now })).status).toBe(0);
		vi.unstubAllGlobals();
	});
	it('any success clears every suspicion', async () => {
		setOnline(true);
		const f = failingCall();
		let t = 1_000_000;
		const now = () => t;
		await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f, now });
		await fetchDiscogs('https://api.discogs.com/releases/9', { fetchImpl: (async () => reply(200, '{}')) as unknown as typeof fetch, now });
		t += 61_000;
		expect((await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f, now })).status).toBe(0);
		vi.unstubAllGlobals();
	});
	it('logs every call, probes included, in a rolling 60 s window shared by the tab', async () => {
		setOnline(true);
		let t = 1_000_000;
		const now = () => t;
		await fetchDiscogs('https://api.discogs.com/releases/1', { fetchImpl: (async () => reply(200, '{}')) as unknown as typeof fetch, now });
		await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: failingCall(), now }); // the call and its probe
		expect(discogsCallsInLastMinute(t)).toBe(3);
		t += 60_000;
		expect(discogsCallsInLastMinute(t)).toBe(0);
		vi.unstubAllGlobals();
	});
	it('a different path does not count as a second failure', async () => {
		setOnline(true);
		const f = failingCall();
		await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f });
		expect((await fetchDiscogs('https://api.discogs.com/releases/8?oauth_signature=a', { fetchImpl: f })).status).toBe(0);
		vi.unstubAllGlobals();
	});
	it('a success in between resets the suspicion', async () => {
		setOnline(true);
		const f = failingCall();
		await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f });
		await fetchDiscogs('https://api.discogs.com/releases/7', { fetchImpl: (async () => reply(200, '{}')) as unknown as typeof fetch });
		expect((await fetchDiscogs('https://api.discogs.com/releases/7?oauth_signature=a', { fetchImpl: f })).status).toBe(0);
		vi.unstubAllGlobals();
	});
	it('online, a rejected call and a rejected probe mean network or 429: status 0', async () => {
		setOnline(true);
		const f = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}) as unknown as typeof fetch;
		expect(await fetchDiscogs('https://api.discogs.com/releases/7', { fetchImpl: f })).toEqual({ status: 0, body: null });
		expect(f).toHaveBeenCalledTimes(2);
		vi.unstubAllGlobals();
	});
	it('online, a probe answering non-2xx is not proof of a bad token: status 0', async () => {
		setOnline(true);
		const f = (async (url: string) => {
			if (url.endsWith('/')) return reply(503, '');
			throw new TypeError('x');
		}) as unknown as typeof fetch;
		expect(await fetchDiscogs('https://api.discogs.com/releases/7', { fetchImpl: f })).toEqual({ status: 0, body: null });
		vi.unstubAllGlobals();
	});
	it('offline: status 0 without probing', async () => {
		setOnline(false);
		const f = vi.fn(async () => {
			throw new TypeError('x');
		}) as unknown as typeof fetch;
		expect(await fetchDiscogs('https://api.discogs.com/releases/7', { fetchImpl: f })).toEqual({ status: 0, body: null });
		expect(f).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});
	it('probes the mock root for a mock URL, and honors an explicit probeUrl', async () => {
		setOnline(true);
		const seen: string[] = [];
		const f = (async (url: string) => {
			seen.push(url);
			if (url.includes('oauth_')) throw new TypeError('x');
			return reply(200, '{}');
		}) as unknown as typeof fetch;
		await fetchDiscogs('http://localhost:5180/disclens/__mock/discogs/releases/7?oauth_token=t', { fetchImpl: f });
		await fetchDiscogs('https://api.discogs.com/releases/7?oauth_token=t', { fetchImpl: f, probeUrl: 'https://probe.example/' });
		expect(seen[1]).toBe('http://localhost:5180/disclens/__mock/discogs/');
		expect(seen[3]).toBe('https://probe.example/');
		vi.unstubAllGlobals();
	});
	it('an abort passes through instead of probing', async () => {
		setOnline(true);
		const f = vi.fn(async () => {
			throw new DOMException('aborted', 'AbortError');
		}) as unknown as typeof fetch;
		await expect(fetchDiscogs('https://api.discogs.com/x', { fetchImpl: f })).rejects.toThrow('aborted');
		expect(f).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});
});

describe('suspect: false and waitForRoom', () => {
	beforeEach(() => {
		resetAuthSuspicion();
		resetDiscogsCalls();
	});
	const failing = (async (url: string) => {
		if (url.includes('oauth_signature')) throw new TypeError('Failed to fetch');
		return new Response('{}', { status: 200 });
	}) as unknown as typeof fetch;
	it('a worker failure (suspect: false) on X followed 61 s later by one Garimpo failure on X does not infer 401', async () => {
		setOnline(true);
		let t = 1_000_000;
		const now = () => t;
		const a = await fetchDiscogs('https://api.discogs.com/releases/7?curr_abbr=BRL&oauth_signature=a', { fetchImpl: failing, now, suspect: false });
		expect(a).toEqual({ status: 0, body: null, probeOk: true });
		t += 61_000;
		const b = await fetchDiscogs('https://api.discogs.com/releases/7?curr_abbr=BRL&oauth_signature=b', { fetchImpl: failing, now });
		expect(b.status).toBe(0);
		vi.unstubAllGlobals();
	});
	it('waitForRoom returns at once below the limit and otherwise sleeps until the oldest call leaves the window', async () => {
		let t = 5_000_000;
		const ok = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
		for (let i = 0; i < 56; i++) {
			await fetchDiscogs('https://api.discogs.com/x', { fetchImpl: ok, now: () => t });
			t += 100;
		}
		const sleeps: number[] = [];
		await waitForRoom(60, { now: () => t, sleep: async (ms) => void sleeps.push(ms) });
		expect(sleeps).toEqual([]);
		await waitForRoom(55, {
			now: () => t,
			sleep: async (ms) => {
				sleeps.push(ms);
				t += ms;
			}
		});
		expect(sleeps.length).toBeGreaterThan(0);
		expect(discogsCallsInLastMinute(t)).toBeLessThan(55);
	});
});
