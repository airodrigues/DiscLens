import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { POST as POST_NEXT } from '../../src/routes/api/sync/next/+server';
import { POST } from '../../src/routes/api/sync/step/+server';
import { fakeCookies, migrate } from './helpers';

const db = env.DB;
const url = new URL('http://localhost:4173/disclens/api/sync/step');

// Only paths that answer before any Discogs call: these tests never reach the network.
function call(opts: { user: boolean; origin?: string | null }) {
	const headers = new Headers();
	if (opts.origin) headers.set('origin', opts.origin);
	return POST({
		locals: { user: opts.user ? { id: 77, username: 'notoken', currency: 'USD', locale: 'pt' } : null },
		cookies: fakeCookies(),
		request: new Request(url, { method: 'POST', headers }),
		url
	} as unknown as Parameters<typeof POST>[0]);
}

beforeAll(async () => {
	await migrate(db);
	await db
		.prepare("INSERT INTO users (id, username, currency, locale, token_enc, created_at) VALUES (77, 'notoken', 'USD', 'pt', NULL, '2026-01-01')")
		.run();
});

describe('POST /api/sync/step guards', () => {
	it('refuses a missing or foreign Origin with 403', async () => {
		expect((await call({ user: true })).status).toBe(403);
		expect((await call({ user: true, origin: 'https://evil.example' })).status).toBe(403);
	});

	it('answers 401 without a user', async () => {
		const res = await call({ user: false, origin: url.origin });
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ error: 'unauthorized' });
	});

	it('answers 400 for an empty body, without touching the database', async () => {
		const res = await call({ user: true, origin: url.origin });
		expect(res.status).toBe(400);
	});
});

describe('POST /api/sync/next guards', () => {
	const nextUrl = new URL('http://localhost:4173/disclens/api/sync/next');
	const callNext = (opts: { user: boolean; origin?: string | null }) => {
		const headers = new Headers();
		if (opts.origin) headers.set('origin', opts.origin);
		return POST_NEXT({
			locals: { user: opts.user ? { id: 77, username: 'notoken', currency: 'USD', locale: 'pt' } : null },
			request: new Request(nextUrl, { method: 'POST', headers }),
			url: nextUrl
		} as unknown as Parameters<typeof POST_NEXT>[0]);
	};

	it('403 for a missing or foreign Origin, 401 without a user, 409 no_token without a token', async () => {
		expect((await callNext({ user: true })).status).toBe(403);
		expect((await callNext({ user: true, origin: 'https://evil.example' })).status).toBe(403);
		expect((await callNext({ user: false, origin: nextUrl.origin })).status).toBe(401);
		const res = await callNext({ user: true, origin: nextUrl.origin });
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: 'no_token' });
	});
});

describe('POST /api/sync/step body checks', () => {
	const withToken = { id: 78, username: 'withtoken', currency: 'USD', locale: 'pt' };
	const post = (body: string, headers: Record<string, string> = {}) =>
		POST({
			locals: { user: withToken },
			cookies: fakeCookies(),
			request: new Request(url, { method: 'POST', body, headers: { origin: url.origin, ...headers } }),
			url
		} as unknown as Parameters<typeof POST>[0]);

	beforeAll(async () => {
		await db
			.prepare("INSERT INTO users (id, username, currency, locale, token_enc, created_at) VALUES (78, 'withtoken', 'USD', 'pt', 'x', '2026-01-01')")
			.run();
	});

	it('a body over 2 MB is 413, before anything is read or written', async () => {
		const big = JSON.stringify({ phase: 'collection', page: 1, token: 't', responses: [{ status: 200, body: 'x'.repeat(2 * 1024 * 1024 + 10) }] });
		const res = await post(big);
		expect(res.status).toBe(413);
		expect(await res.json()).toEqual({ error: 'too_large' });
	});

	it.each([
		['not JSON', 'nope'],
		['an unknown phase', JSON.stringify({ phase: 'done', page: 1, token: 't', responses: [] })],
		['a missing token', JSON.stringify({ phase: 'folders', page: 1, responses: [] })],
		['a missing page', JSON.stringify({ phase: 'folders', token: 't', responses: [] })],
		['responses that are not a list', JSON.stringify({ phase: 'folders', page: 1, token: 't', responses: 'x' })],
		['a response without a numeric status', JSON.stringify({ phase: 'folders', page: 1, token: 't', responses: [{ body: {} }] })],
		['more than two responses', JSON.stringify({ phase: 'folders', page: 1, token: 't', responses: [{ status: 200 }, { status: 200 }, { status: 200 }] })]
	])('%s is 400', async (_name, body) => {
		expect((await post(body)).status).toBe(400);
	});

	it('a chunked body (no content-length) over 2 MB is cut off while reading: 413', async () => {
		const chunk = new TextEncoder().encode('x'.repeat(256 * 1024));
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(c) {
				if (sent >= 20) return c.close();
				sent++;
				c.enqueue(chunk);
			}
		});
		const res = await POST({
			locals: { user: withToken },
			cookies: fakeCookies(),
			request: new Request(url, { method: 'POST', body, headers: { origin: url.origin }, duplex: 'half' } as RequestInit),
			url
		} as unknown as Parameters<typeof POST>[0]);
		expect(res.status).toBe(413);
		expect(sent).toBeLessThan(20); // the stream was abandoned, not read to the end
	});

	it('a well-formed step nobody claimed is 409 busy', async () => {
		const res = await post(JSON.stringify({ phase: 'folders', page: 1, token: 't', responses: [{ status: 200, body: {} }, { status: 200, body: {} }] }));
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: 'busy' });
	});
});
