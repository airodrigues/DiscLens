import { describe, expect, it } from 'vitest';
import { forcedMockStatus } from '../../src/lib/server/discogs/mock';
import {
	DiscogsError,
	USER_AGENT,
	accessToken,
	clientFor,
	createDiscogsClient,
	requestToken
} from '../../src/lib/server/discogs/client';
import { encrypt } from '../../src/lib/server/crypto';
import { TEST_KEY_B64 } from './helpers';

const CK = 'test-consumer-key';
const CS = 'test-consumer-secret';

type Call = { url: string; init: RequestInit };
type Resp = { status: number; body?: unknown; headers?: Record<string, string> };

function fakeFetch(responses: Resp[]) {
	const calls: Call[] = [];
	const f = (async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init: init ?? {} });
		const r = responses[Math.min(calls.length - 1, responses.length - 1)];
		return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {}), {
			status: r.status,
			headers: r.headers
		});
	}) as typeof fetch;
	return { f, calls };
}
const headerOf = (c: Call, name: string) => new Headers(c.init.headers).get(name);

function make(responses: Resp[], token?: { key: string; secret: string }) {
	const { f, calls } = fakeFetch(responses);
	const sleeps: number[] = [];
	const client = createDiscogsClient({
		consumerKey: CK,
		consumerSecret: CS,
		token,
		fetch: f,
		sleep: async (ms) => {
			sleeps.push(ms);
		}
	});
	return { client, calls, sleeps };
}

describe('discogs client', () => {
	it('sends the exact User-Agent and key/secret auth without a user token', async () => {
		const { client, calls } = make([{ status: 200, body: { ok: 1 } }]);
		await client.get('/releases/1', { curr_abbr: 'BRL' });
		expect(calls[0].url).toBe('https://api.discogs.com/releases/1?curr_abbr=BRL');
		expect(headerOf(calls[0], 'user-agent')).toBe('DiscLens/1.0 +https://toolcraftweb.com/disclens');
		expect(USER_AGENT).toBe('DiscLens/1.0 +https://toolcraftweb.com/disclens');
		expect(headerOf(calls[0], 'authorization')).toBe(`Discogs key=${CK}, secret=${CS}`);
		expect(calls[0].init.method ?? 'GET').toBe('GET');
	});

	it('signs with OAuth PLAINTEXT when a user token is present', async () => {
		const { client, calls } = make([{ status: 200 }], { key: 'tok-key', secret: 'tok-secret' });
		await client.get('/oauth/identity');
		const auth = headerOf(calls[0], 'authorization')!;
		expect(auth.startsWith('OAuth ')).toBe(true);
		expect(auth).toContain(`oauth_consumer_key="${CK}"`);
		expect(auth).toContain('oauth_token="tok-key"');
		expect(auth).toContain('oauth_signature_method="PLAINTEXT"');
		expect(auth).toContain(`oauth_signature="${CS}&tok-secret"`);
		expect(auth).toMatch(/oauth_nonce="[^"]+"/);
		expect(auth).toMatch(/oauth_timestamp="\d+"/);
		expect(headerOf(calls[0], 'user-agent')).toBe(USER_AGENT);
	});

	it('uses a fresh nonce on every attempt', async () => {
		const { client, calls } = make([{ status: 429 }, { status: 429 }, { status: 200 }], { key: 'k', secret: 's' });
		await client.get('/x');
		const nonces = calls.map((c) => /oauth_nonce="([^"]+)"/.exec(headerOf(c, 'authorization')!)![1]);
		expect(calls).toHaveLength(3);
		expect(new Set(nonces).size).toBe(3);
	});

	it('cancels the body of error responses', async () => {
		let cancelled = 0;
		const f = (async () => {
			const body = new ReadableStream({ cancel: () => void cancelled++ });
			return new Response(body, { status: 500 });
		}) as unknown as typeof fetch;
		const client = createDiscogsClient({ consumerKey: CK, consumerSecret: CS, fetch: f });
		await client.get('/x').catch(() => {});
		expect(cancelled).toBe(1);
	});

	it('reads the rate limit headers', async () => {
		const { client } = make([
			{
				status: 200,
				headers: {
					'X-Discogs-Ratelimit': '60',
					'X-Discogs-Ratelimit-Used': '3',
					'X-Discogs-Ratelimit-Remaining': '57'
				}
			}
		]);
		const r = await client.get('/x');
		expect(r.rate).toEqual({ limit: 60, used: 3, remaining: 57 });
	});

	it('retries 429, 429, 200 after two waits', async () => {
		const { client, calls, sleeps } = make([{ status: 429 }, { status: 429 }, { status: 200, body: { a: 1 } }]);
		const r = await client.get<{ a: number }>('/x');
		expect(r.data.a).toBe(1);
		expect(calls).toHaveLength(3);
		expect(sleeps).toEqual([2000, 2000]);
	});

	it('throws DiscogsError(429) after three 429s', async () => {
		const { client, calls } = make([{ status: 429 }]);
		const err = await client.get('/x').catch((e) => e);
		expect(err).toBeInstanceOf(DiscogsError);
		expect(err.status).toBe(429);
		expect(calls).toHaveLength(3);
	});

	it('throws DiscogsError(401) without retrying', async () => {
		const { client, calls } = make([{ status: 401 }]);
		const err = await client.get('/x').catch((e) => e);
		expect(err).toBeInstanceOf(DiscogsError);
		expect(err.status).toBe(401);
		expect(calls).toHaveLength(1);
	});

	it('error messages never carry credentials or query strings', async () => {
		const { client } = make([{ status: 500 }], { key: 'tok-key', secret: 'tok-secret' });
		const err = await client.get('/x', { token: 'leaky-query-value' }).catch((e) => e);
		for (const s of [CK, CS, 'tok-key', 'tok-secret', 'leaky-query-value', 'Authorization']) {
			expect(err.message).not.toContain(s);
		}
	});
});

describe('oauth helpers', () => {
	const env = { DISCOGS_CONSUMER_KEY: CK, DISCOGS_CONSUMER_SECRET: CS, TOKEN_ENC_KEY: TEST_KEY_B64 };

	it('requestToken parses the response and builds the authorize URL', async () => {
		const { f, calls } = fakeFetch([
			{ status: 200, body: 'oauth_token=rt&oauth_token_secret=rs&oauth_callback_confirmed=true' }
		]);
		const r = await requestToken(env, 'https://example.test/cb', { fetch: f });
		expect(r).toEqual({
			key: 'rt',
			secret: 'rs',
			authorizeUrl: 'https://www.discogs.com/oauth/authorize?oauth_token=rt'
		});
		const auth = headerOf(calls[0], 'authorization')!;
		expect(auth).toContain('oauth_signature_method="PLAINTEXT"');
		expect(auth).toContain(`oauth_signature="${CS}&"`);
		expect(auth).toContain(`oauth_callback="${encodeURIComponent('https://example.test/cb')}"`);
	});

	it('accessToken sends the verifier and request token', async () => {
		const { f, calls } = fakeFetch([{ status: 200, body: 'oauth_token=at&oauth_token_secret=as' }]);
		const r = await accessToken(env, { key: 'rt', secret: 'rs' }, 'ver', { fetch: f });
		expect(r).toEqual({ key: 'at', secret: 'as' });
		const auth = headerOf(calls[0], 'authorization')!;
		expect(auth).toContain('oauth_token="rt"');
		expect(auth).toContain('oauth_verifier="ver"');
		expect(auth).toContain(`oauth_signature="${CS}&rs"`);
	});

	it('requestToken failure throws DiscogsError', async () => {
		const { f } = fakeFetch([{ status: 401, body: 'nope' }]);
		await expect(requestToken(env, 'https://example.test/cb', { fetch: f })).rejects.toBeInstanceOf(DiscogsError);
	});
});

describe('mock mode', () => {
	const env = {
		DISCOGS_CONSUMER_KEY: CK,
		DISCOGS_CONSUMER_SECRET: CS,
		TOKEN_ENC_KEY: TEST_KEY_B64,
		DISCOGS_MOCK: '1',
		ALLOW_MOCK: '1'
	};

	it('serves identity and user fixtures and 404s unknown paths', async () => {
		const tokenEnc = await encrypt(
			JSON.stringify({ key: 'mock-access-token', secret: 'mock-access-secret' }),
			TEST_KEY_B64,
			'user-token'
		);
		const client = await clientFor(env, { tokenEnc });
		expect((await client.get('/oauth/identity')).data).toMatchObject({ id: 9001, username: 'mockuser' });
		expect((await client.get<{ curr_abbr: string }>('/users/mockuser')).data.curr_abbr).toBe('BRL');
		await expect(client.get('/nothing')).rejects.toMatchObject({ status: 404 });
	});

	it('forced status makes calls fail', async () => {
		const client = await clientFor(env, undefined, { mockStatus: 401 });
		await expect(client.get('/oauth/identity')).rejects.toMatchObject({ status: 401 });
	});

	it('oauth flow points back at the callback', async () => {
		const rt = await requestToken(env, 'http://localhost:4173/disclens/auth/callback');
		expect(rt.authorizeUrl.startsWith('http://localhost:4173/disclens/auth/callback?')).toBe(true);
		expect(new URL(rt.authorizeUrl).searchParams.get('oauth_token')).toBe(rt.key);
		const at = await accessToken(env, rt, 'whatever');
		expect(at.key).toBeTruthy();
	});
});

describe('mock status header', () => {
	it('has no effect when DISCOGS_MOCK is unset', async () => {
		expect(forcedMockStatus(undefined, '401')).toBeUndefined();
		expect(forcedMockStatus('', '401')).toBeUndefined();
		// clientFor also ignores mockStatus outside mock mode: the injected (real-path) fetch is used.
		const { f, calls } = fakeFetch([{ status: 200, body: { ok: true } }]);
		const env = { DISCOGS_CONSUMER_KEY: CK, DISCOGS_CONSUMER_SECRET: CS, TOKEN_ENC_KEY: TEST_KEY_B64 };
		const client = await clientFor(env, undefined, { mockStatus: 401, fetch: f });
		await expect(client.get('/x')).resolves.toMatchObject({ data: { ok: true } });
		expect(calls).toHaveLength(1);
	});

	it('is honored in mock mode, for error statuses only', () => {
		expect(forcedMockStatus('1', '401')).toBe(401);
		expect(forcedMockStatus('1', '200')).toBeUndefined();
		expect(forcedMockStatus('1', null)).toBeUndefined();
		expect(forcedMockStatus('1', 'abc')).toBeUndefined();
	});
});
