import { env } from 'cloudflare:workers';
import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { apiUser, requireUser } from '../../src/lib/server/require-user';
import { load as collection } from '../../src/routes/(app)/collection/+page.server';
import { load as dashboard } from '../../src/routes/(app)/dashboard/+page.server';
import { load as deals } from '../../src/routes/(app)/deals/+page.server';
import { load as wantlist } from '../../src/routes/(app)/wantlist/+page.server';
import { GET as library } from '../../src/routes/api/library/+server';
import { GET as random } from '../../src/routes/api/random/+server';
import { POST as releaseMatch } from '../../src/routes/api/release/[id]/match/+server';
import { POST as searchMatch } from '../../src/routes/api/search/match/+server';

void env;
const signedOut = { user: null } as App.Locals;
const asLoad = <T>(fn: T) => fn as unknown as (e: unknown) => Promise<unknown>;

/** What a signed-out request must produce: the redirect to the landing page, not a TypeError from `user!`. */
async function redirectOf(run: () => unknown) {
	try {
		await run();
	} catch (err) {
		if (isRedirect(err)) return { status: err.status, location: err.location };
		throw err;
	}
	return undefined;
}

describe('requireUser', () => {
	it('returns the user when signed in and redirects to the landing page otherwise', async () => {
		const user = { id: 1, username: 'u', currency: 'BRL', locale: 'pt' as const };
		expect(requireUser({ user })).toBe(user);
		expect(await redirectOf(() => requireUser(signedOut))).toEqual({ status: 303, location: '/disclens' });
	});
});

describe('every (app) page load, signed out', () => {
	const event = { locals: signedOut, url: new URL('http://localhost/disclens/x'), parent: async () => ({}) };
	for (const [name, load] of Object.entries({ collection, dashboard, deals, wantlist })) {
		it(`${name} redirects instead of throwing a TypeError`, async () => {
			expect(await redirectOf(() => asLoad(load)(event))).toEqual({ status: 303, location: '/disclens' });
		});
	}
});

describe('API routes, signed out', () => {
	it('apiUser answers 401 JSON', async () => {
		const r = apiUser(signedOut) as Response;
		expect([r.status, await r.json()]).toEqual([401, { error: 'unauthorized' }]);
	});
	for (const [name, handler] of Object.entries({ library, random, searchMatch, releaseMatch })) {
		it(`${name} answers 401`, async () => {
			const url = new URL('http://localhost/disclens/api/x?q=abc');
			const res = (await asLoad(handler)({ locals: signedOut, cookies: {}, request: new Request(url, { method: 'POST', headers: { origin: url.origin }, body: '{}' }), params: { id: '1' }, url })) as Response;
			expect(res.status).toBe(401);
		});
	}
});
