import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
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

	it('answers 409 no_token for a user without a Discogs token', async () => {
		const res = await call({ user: true, origin: url.origin });
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: 'no_token' });
	});
});
