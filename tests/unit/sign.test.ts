import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { allowedRequest, baseString, discogsBase, signUrl } from '../../src/lib/server/discogs/sign';

const env = { DISCOGS_CONSUMER_KEY: 'ck', DISCOGS_CONSUMER_SECRET: 'cs&!x' };
const enc = (s: string) =>
	encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const now = () => 1_700_000_000_000;
const nonce = () => 'abc123';
const me = { username: 'me', currency: 'BRL' };

describe('baseString', () => {
	it('reproduces the RFC 5849 3.4.1.1 normalization', () => {
		const params = {
			b5: '=%3D',
			a3: 'a',
			'c@': '',
			a2: 'r b',
			oauth_consumer_key: '9djdj82h48djs9d2',
			oauth_token: 'kkk9d7dh3k39sjv7',
			oauth_signature_method: 'HMAC-SHA1',
			oauth_timestamp: '137131201',
			oauth_nonce: '7d8f3e4a',
			c2: ''
		};
		expect(baseString('GET', 'http://example.com/request', params)).toBe(
			'GET&http%3A%2F%2Fexample.com%2Frequest&a2%3Dr%2520b%26a3%3Da%26b5%3D%253D%25253D%26c%2540%3D%26c2%3D' +
				'%26oauth_consumer_key%3D9djdj82h48djs9d2%26oauth_nonce%3D7d8f3e4a%26oauth_signature_method%3DHMAC-SHA1' +
				'%26oauth_timestamp%3D137131201%26oauth_token%3Dkkk9d7dh3k39sjv7'
		);
	});
});

describe('signUrl', () => {
	async function check(token?: { key: string; secret: string }) {
		const url = new URL(
			await signUrl(env, 'http://localhost:5180', '/releases/12', { curr_abbr: 'BRL' }, token, undefined, now, nonce)
		);
		const p = Object.fromEntries(url.searchParams);
		const { oauth_signature, ...rest } = p;
		const base = baseString('GET', 'https://api.discogs.com/releases/12', rest);
		const key = enc(env.DISCOGS_CONSUMER_SECRET) + '&' + (token ? enc(token.secret) : '');
		expect(oauth_signature).toBe(createHmac('sha1', key).update(base).digest('base64'));
		return p;
	}
	it('signs with a token', async () => {
		const p = await check({ key: 'tk', secret: 'ts!' });
		expect(p).toMatchObject({
			oauth_token: 'tk',
			oauth_consumer_key: 'ck',
			oauth_nonce: 'abc123',
			oauth_timestamp: '1700000000'
		});
	});
	it('signs without a token (key ends with &)', async () => {
		const p = await check();
		expect(p.oauth_token).toBeUndefined();
	});
	it('carries every oauth_* field and the extras in the query', async () => {
		const u = new URL(
			await signUrl(env, 'http://x', '/oauth/access_token', {}, { key: 'a', secret: 'b' }, { oauth_verifier: 'v' }, now, nonce)
		);
		for (const k of [
			'oauth_consumer_key',
			'oauth_nonce',
			'oauth_signature_method',
			'oauth_timestamp',
			'oauth_version',
			'oauth_token',
			'oauth_verifier',
			'oauth_signature'
		])
			expect(u.searchParams.has(k), k).toBe(true);
		expect(u.searchParams.get('oauth_signature_method')).toBe('HMAC-SHA1');
		expect(u.searchParams.get('oauth_version')).toBe('1.0');
	});
	it('mock URLs keep the real-path signature', async () => {
		const real = new URL(await signUrl(env, 'http://x', '/oauth/identity', {}, undefined, undefined, now, nonce));
		const mock = new URL(
			await signUrl({ ...env, DISCOGS_MOCK: '1', ALLOW_MOCK: '1' }, 'http://x', '/oauth/identity', {}, undefined, undefined, now, nonce)
		);
		expect(mock.origin + mock.pathname).toBe('http://x/disclens/__mock/discogs/oauth/identity');
		expect(mock.searchParams.get('oauth_signature')).toBe(real.searchParams.get('oauth_signature'));
	});
});

describe('discogsBase', () => {
	it('switches only with DISCOGS_MOCK=1 and ALLOW_MOCK=1', () => {
		expect(discogsBase(env, 'http://x')).toBe('https://api.discogs.com');
		expect(discogsBase({ ...env, DISCOGS_MOCK: '1' }, 'http://x')).toBe('https://api.discogs.com');
		expect(discogsBase({ ...env, ALLOW_MOCK: '1' }, 'http://x')).toBe('https://api.discogs.com');
		expect(discogsBase({ ...env, DISCOGS_MOCK: '1', ALLOW_MOCK: '1' }, 'http://x')).toBe('http://x/disclens/__mock/discogs');
	});
});

describe('allowedRequest', () => {
	it.each([
		['/users/other/wants', {}, me, false],
		['/users/me/wants', { page: 2, per_page: 100 }, me, true],
		['/users/me/wants', { page: 2, per_page: 101 }, me, false],
		['/users/me/wants', { page: 0 }, me, false],
		['/users/me/collection/folders/0/releases', { page: 1 }, me, true],
		['/users/me', {}, me, true],
		['/users/me/other', {}, me, false],
		['/releases/12', { curr_abbr: 'EUR' }, me, false],
		['/releases/12', { curr_abbr: 'BRL' }, me, true],
		['/releases/abc', {}, me, false],
		['/releases/12', { foo: 'x' }, me, false],
		['/masters/5/versions', { per_page: 5 }, me, true],
		['/masters/5/versions', { per_page: 6 }, me, false],
		['/database/search', { q: 'xx', type: 'release', per_page: 20 }, me, true],
		['/database/search', { q: 'x', type: 'artist' }, me, false],
		['/oauth/identity', {}, null, false],
		['/oauth/identity', {}, me, true],
		['/oauth/request_token', {}, null, true],
		['/oauth/access_token', {}, null, true],
		['/oauth/request_token', {}, me, false],
		['/oauth/access_token', {}, me, false],
		['/users/me/wants', {}, null, false]
	] as const)('%s %j -> %s', (path, query, who, ok) => {
		expect(allowedRequest(path, query, who)).toBe(ok);
	});
	it('decodes the username segment', () => {
		expect(allowedRequest('/users/a%20b/wants', {}, { username: 'a b', currency: 'USD' })).toBe(true);
	});
});

describe('known answer (independent computation)', () => {
	// Base string and signature computed once with a hand-written RFC 3986 encoder and Node's createHmac, not with sign.ts.
	const kaEnv = { DISCOGS_CONSUMER_KEY: 'ckey', DISCOGS_CONSUMER_SECRET: "c'secret!" };
	const query = { q: "Don't (stop)! *now*" };
	it('matches the literal base string and signature, with !\'()* in the query', async () => {
		const url = new URL(
			await signUrl(kaEnv, 'http://x', '/database/search', query, { key: 'tkey', secret: 'tsec(*)' }, undefined, now, () => 'n0nce')
		);
		const { oauth_signature, ...rest } = Object.fromEntries(url.searchParams);
		expect(baseString('GET', 'https://api.discogs.com/database/search', rest)).toBe(
			'GET&https%3A%2F%2Fapi.discogs.com%2Fdatabase%2Fsearch&oauth_consumer_key%3Dckey%26oauth_nonce%3Dn0nce%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D1700000000%26oauth_token%3Dtkey%26oauth_version%3D1.0%26q%3DDon%2527t%2520%2528stop%2529%2521%2520%252Anow%252A'
		);
		expect(oauth_signature).toBe('r2xaasziHIq3xXVIYF270a4JJEc=');
	});
});

describe('signUrl refuses oauth_* keys in the query', () => {
	it('throws', async () => {
		for (const k of ['oauth_token', 'oauth_signature', 'oauth_nonce']) {
			await expect(signUrl(env, 'http://x', '/releases/1', { [k]: 'x' }, undefined, undefined, now, nonce)).rejects.toThrow();
		}
	});
});

describe('allowedRequest /database/search values', () => {
	it.each([
		[{ q: 'a', type: 'release', per_page: 20 }, false],
		[{ q: 'ab', type: 'release', per_page: 20 }, true],
		[{ q: 'x'.repeat(101) }, false],
		[{ barcode: '12345' }, false],
		[{ barcode: '0123456789012' }, true],
		[{ barcode: '01234567890ab' }, false],
		[{ q: 'abc', barcode: '0123456789012' }, false]
	] as const)('%j -> %s', (query, ok) => {
		expect(allowedRequest('/database/search', query, me)).toBe(ok);
	});
});

describe('mock route', () => {
	it('answers 404 for a non-localhost URL', async () => {
		const { GET } = await import('../../src/routes/__mock/discogs/[...path]/+server');
		const url = new URL('https://example.test/disclens/__mock/discogs/oauth/identity');
		const res = await GET({ params: { path: 'oauth/identity' }, url } as unknown as Parameters<typeof GET>[0]);
		expect(res.status).toBe(404);
	});
});

describe('allowedRequest /database/search song query', () => {
	const song = { track: 'lua de marco', type: 'release', sort: 'have', sort_order: 'desc', per_page: 50, page: 1 };
	const without = (k: string) => Object.fromEntries(Object.entries(song).filter(([key]) => key !== k));
	it.each([
		['page 1', song, true],
		['page 20', { ...song, page: 20 }, true],
		['page 0', { ...song, page: 0 }, false],
		['page 21', { ...song, page: 21 }, false],
		['per_page 20', { ...song, per_page: 20 }, false],
		['per_page 100', { ...song, per_page: 100 }, false],
		['sort year', { ...song, sort: 'year' }, false],
		['sort_order asc', { ...song, sort_order: 'asc' }, false],
		['type master', { ...song, type: 'master' }, false],
		['track of 1', { ...song, track: 'x' }, false],
		['track of 101', { ...song, track: 'x'.repeat(101) }, false],
		['track of 100', { ...song, track: 'x'.repeat(100) }, true],
		['track with q', { ...song, q: 'abc' }, false],
		['track with barcode', { ...song, barcode: '0123456789012' }, false],
		['no sort', without('sort'), false],
		['sort without track', { q: 'abc', sort: 'have' }, false],
		['sort_order without track', { q: 'abc', sort_order: 'desc' }, false],
		['page without track', { q: 'abc', page: 1 }, false],
		['per_page 50 without track', { q: 'abc', type: 'release', per_page: 50 }, false],
		['per_page 20 q still fine', { q: 'abc', type: 'release', per_page: 20 }, true]
	] as const)('%s', (_name, query, ok) => {
		expect(allowedRequest('/database/search', query as Record<string, string | number>, me)).toBe(ok);
	});
});
