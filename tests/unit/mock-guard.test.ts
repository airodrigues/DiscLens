import { env as cfEnv } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';
import { devUserId } from '../../src/lib/server/dev-user';
import { discogsEnv } from '../../src/lib/server/discogs-env';
import { clientFor } from '../../src/lib/server/discogs/client';
import { isLocalHost, mockActive } from '../../src/lib/server/discogs/mock';
import { runTick } from '../../src/lib/server/jobs/tick';
import { fakeCookies, migrate, TEST_KEY_B64 } from './helpers';

const e = cfEnv as unknown as Record<string, string | undefined>;
const saved = { mock: e.DISCOGS_MOCK, dev: e.DEV_USER_ID };
afterEach(() => {
	e.DISCOGS_MOCK = saved.mock;
	e.DEV_USER_ID = saved.dev;
});
const url = (host: string) => new URL(`http://${host}/disclens/x`);

describe('isLocalHost', () => {
	it('is true for localhost and 127.0.0.1 only', () => {
		expect(isLocalHost('localhost')).toBe(true);
		expect(isLocalHost('127.0.0.1')).toBe(true);
		for (const h of ['toolcraftweb.com', 'localhost.evil.com', '127.0.0.2', '0.0.0.0', '[::1]', '', 'disclens.workers.dev']) expect(isLocalHost(h)).toBe(false);
	});
});

describe('DISCOGS_MOCK needs a localhost request (app) or ALLOW_MOCK (cron)', () => {
	it('mockActive needs both variables', () => {
		expect(mockActive({ DISCOGS_MOCK: '1' })).toBe(false);
		expect(mockActive({ ALLOW_MOCK: '1' })).toBe(false);
		expect(mockActive({ DISCOGS_MOCK: '1', ALLOW_MOCK: '1' })).toBe(true);
	});

	it('discogsEnv keeps the mock for localhost and 127.0.0.1 and drops it for any other host', () => {
		e.DISCOGS_MOCK = '1';
		for (const h of ['localhost:4173', '127.0.0.1:5173']) expect(mockActive(discogsEnv(url(h)))).toBe(true);
		for (const h of ['toolcraftweb.com', 'disclens.example.workers.dev']) {
			const denv = discogsEnv(url(h));
			expect(mockActive(denv)).toBe(false);
			expect(denv.DISCOGS_MOCK).toBeUndefined();
		}
	});

	it('discogsEnv leaves everything else of the environment alone', () => {
		expect(discogsEnv(url('localhost')).DB).toBeDefined();
	});

	it('clientFor with only DISCOGS_MOCK uses the real transport (the injected fetch), not the fixtures', async () => {
		const calls: string[] = [];
		const f = (async (input: string | URL | Request) => {
			calls.push(String(input));
			return new Response('{"ok":true}', { status: 200 });
		}) as typeof fetch;
		const base = { DISCOGS_CONSUMER_KEY: 'k', DISCOGS_CONSUMER_SECRET: 's', TOKEN_ENC_KEY: TEST_KEY_B64 };
		await (await clientFor({ ...base, DISCOGS_MOCK: '1' }, undefined, { fetch: f })).get('/x');
		expect(calls).toEqual(['https://api.discogs.com/x']);
		const mock = await clientFor({ ...base, DISCOGS_MOCK: '1', ALLOW_MOCK: '1' }, undefined, { fetch: f });
		await expect(mock.get('/oauth/identity')).resolves.toMatchObject({ data: { username: 'mockuser' } });
		expect(calls).toHaveLength(1);
	});

	it('the cron job ignores a lone DISCOGS_MOCK: it fetches through the transport it was given', async () => {
		await migrate(cfEnv.DB);
		const { encrypt } = await import('../../src/lib/server/crypto');
		const tokenEnc = await encrypt(JSON.stringify({ key: 'k', secret: 's' }), TEST_KEY_B64, 'user-token');
		await cfEnv.DB.batch([
			cfEnv.DB.prepare('DELETE FROM job_state'),
			cfEnv.DB.prepare('DELETE FROM collection_items'),
			cfEnv.DB.prepare('DELETE FROM users'),
			cfEnv.DB.prepare("INSERT INTO users (id, username, currency, token_enc, created_at) VALUES (7, 'u7', 'BRL', ?, '2026-01-01')").bind(tokenEnc),
			cfEnv.DB.prepare("INSERT OR IGNORE INTO releases (user_id, id, title, artist, format, format_text, genres, styles, search_text) VALUES (7, 500001, 't', 'a', 'LP', 'LP', '[]', '[]', 'x')"),
			cfEnv.DB.prepare("INSERT INTO collection_items (user_id, instance_id, release_id, folder_id, date_added) VALUES (7, 1, 500001, 1, 'x')")
		]);
		const calls: string[] = [];
		const f = (async (input: string | URL | Request) => {
			calls.push(String(input));
			return new Response('{}', { status: 404 });
		}) as typeof fetch;
		const base = { DB: cfEnv.DB, DISCOGS_CONSUMER_KEY: 'k', DISCOGS_CONSUMER_SECRET: 's', TOKEN_ENC_KEY: TEST_KEY_B64 };
		await runTick({ ...base, DISCOGS_MOCK: '1' }, new Date('2026-11-14T12:01:00Z'), 6, { fetch: f, sleep: async () => {} });
		expect(calls.some((c) => c.startsWith('https://api.discogs.com/releases/500001'))).toBe(true);
	});
});

describe('the dev user needs DEV_USER_ID and a localhost request', () => {
	it('is honored on localhost and 127.0.0.1, with the cookie override and 0 = signed out', () => {
		const dev = { DEV_USER_ID: '1' };
		for (const h of ['localhost:4173', '127.0.0.1']) {
			expect(devUserId(dev, fakeCookies(), url(h))).toBe(1);
			expect(devUserId(dev, fakeCookies({ dl_dev_user: '3' }), url(h))).toBe(3);
			expect(devUserId(dev, fakeCookies({ dl_dev_user: '0' }), url(h))).toBeNull();
		}
	});
	it('is never honored on another host, whatever the cookie says', () => {
		const dev = { DEV_USER_ID: '1' };
		for (const h of ['toolcraftweb.com', 'disclens.example.workers.dev', '127.0.0.2']) {
			expect(devUserId(dev, fakeCookies(), url(h))).toBeNull();
			expect(devUserId(dev, fakeCookies({ dl_dev_user: '3' }), url(h))).toBeNull();
		}
	});
	it('is never honored without DEV_USER_ID', () => {
		expect(devUserId({}, fakeCookies({ dl_dev_user: '3' }), url('localhost'))).toBeNull();
	});
});
