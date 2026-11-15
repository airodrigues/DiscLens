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
		['/database/search', { q: 'x', type: 'release', per_page: 20 }, me, true],
		['/database/search', { q: 'x', type: 'artist' }, me, false],
		['/oauth/identity', {}, null, false],
		['/oauth/identity', {}, me, true],
		['/oauth/request_token', {}, null, true],
		['/oauth/access_token', {}, null, true],
		['/users/me/wants', {}, null, false]
	] as const)('%s %j -> %s', (path, query, who, ok) => {
		expect(allowedRequest(path, query, who)).toBe(ok);
	});
	it('decodes the username segment', () => {
		expect(allowedRequest('/users/a%20b/wants', {}, { username: 'a b', currency: 'USD' })).toBe(true);
	});
});
