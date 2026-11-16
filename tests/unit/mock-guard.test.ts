import { env as cfEnv } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';
import { devUserId } from '../../src/lib/server/dev-user';
import { discogsEnv } from '../../src/lib/server/discogs-env';
import { answerMockUrl, isLocalHost, mockActive } from '../../src/lib/server/discogs/mock';
import { fakeCookies } from './helpers';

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

describe('mock song search', () => {
	const ask = async (track: string, page: number) => {
		const u = new URL('https://api.discogs.com/database/search');
		for (const [k, v] of Object.entries({ track, type: 'release', sort: 'have', sort_order: 'desc', per_page: 50, page })) u.searchParams.set(k, String(v));
		return (await answerMockUrl(u).then((r) => r.json())) as { pagination: { items: number; pages: number; page: number }; results: Array<{ id: number }> };
	};
	it('pages the tracks fixture: 50 then 10, and a non-matching term is empty', async () => {
		const p1 = await ask('Lua de Março', 1);
		expect([p1.results.length, p1.pagination.items, p1.pagination.pages, p1.pagination.page]).toEqual([50, 60, 2, 1]);
		const p2 = await ask('Lua de Março', 2);
		expect(p2.results.length).toBe(10);
		expect(new Set([...p1.results, ...p2.results].map((r) => r.id)).size).toBe(60);
		const none = await ask('zzzz nothing', 1);
		expect([none.results.length, none.pagination.items]).toEqual([0, 0]);
	});
});
