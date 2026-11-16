import { describe, expect, it } from 'vitest';
import { GarimpoError, libraryTracks, searchDiscogs, searchTracks } from '../../src/lib/garimpo-client';

const refusing = (status: number, error: string) => (async () => new Response(JSON.stringify({ error }), { status })) as unknown as typeof fetch;

describe('Garimpo sign refusals keep their own code (the screen words them)', () => {
	it.each([
		[409, 'no_token'],
		[400, 'not_allowed']
	])('a sign answer of %i %s becomes the %s code', async (status, code) => {
		const err = await searchDiscogs('miles', undefined, refusing(status, code)).catch((e) => e);
		expect(err).toBeInstanceOf(GarimpoError);
		expect(err.code).toBe(code);
	});
});

describe('Garimpo reconnect', () => {
	it('a 403 reconnect_needed from our server is its own code; a 401 stays "no session"', async () => {
		expect(((await searchDiscogs('miles', undefined, refusing(403, 'reconnect_needed')).catch((e) => e)) as GarimpoError).code).toBe('reconnect_needed');
		expect(((await searchDiscogs('miles', undefined, refusing(401, 'unauthorized')).catch((e) => e)) as GarimpoError).code).toBe('unauthorized');
	});
});

describe('song search client', () => {
	const calls: Array<{ url: string; body?: string }> = [];
	const fake = (discogsBody: unknown, discogsStatus = 200) =>
		(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			calls.push({ url, body: init?.body as string | undefined });
			if (url.includes('/api/discogs/sign')) return new Response(JSON.stringify({ url: 'https://api.discogs.com/signed' }));
			if (url.includes('/api/search/match')) return new Response(JSON.stringify([]));
			if (url.includes('/api/search/tracks')) return new Response(JSON.stringify({ results: [], read: 1, total: 2 }));
			return new Response(JSON.stringify(discogsBody), { status: discogsStatus });
		}) as unknown as typeof fetch;

	it('signs the song query with the page asked and reads items/pages from pagination', async () => {
		calls.length = 0;
		const out = await searchTracks('lua de marco', 3, undefined, fake({ pagination: { items: 120, pages: 3 }, results: [] }));
		expect(out).toEqual({ results: [], items: 120, pages: 3 });
		const signed = JSON.parse(calls.find((c) => c.url.includes('/api/discogs/sign'))!.body!);
		expect(signed).toEqual({
			path: '/database/search',
			query: { track: 'lua de marco', type: 'release', sort: 'have', sort_order: 'desc', per_page: 50, page: 3 }
		});
	});
	it('items/pages are 0/0 when pagination is missing', async () => {
		expect(await searchTracks('lua de marco', 1, undefined, fake({ results: [] }))).toEqual({ results: [], items: 0, pages: 0 });
	});
	it('a 401 from Discogs is reconnect_needed', async () => {
		const err = await searchTracks('lua de marco', 1, undefined, fake({}, 401)).catch((e) => e);
		expect(err).toBeInstanceOf(GarimpoError);
		expect(err.code).toBe('reconnect_needed');
	});
	it('libraryTracks GETs /api/search/tracks?q=', async () => {
		calls.length = 0;
		const ans = await libraryTracks('lua & março', undefined, fake({}));
		expect(ans).toEqual({ results: [], read: 1, total: 2 });
		expect(calls[0].url).toMatch(/\/disclens\/api\/search\/tracks\?q=lua%20%26%20mar%C3%A7o$/);
	});
});
