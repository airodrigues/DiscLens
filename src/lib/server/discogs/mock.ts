// Fixture-backed stand-in for api.discogs.com, used when DISCOGS_MOCK === '1' (e2e and local demos).
// The tokens below are fake, fixed strings.
import identity from './fixtures/identity.json';
import userMockuser from './fixtures/user-mockuser.json';
import mockCollection from './fixtures/mockuser-collection.json';
import mockWants from './fixtures/mockuser-wants.json';
import mockFolders from './fixtures/mockuser-folders.json';
import mockValue from './fixtures/mockuser-value.json';

export const MOCK_REQUEST_TOKEN = { key: 'mock-request-token', secret: 'mock-request-secret' };
export const MOCK_ACCESS_TOKEN = { key: 'mock-access-token', secret: 'mock-access-secret' };
export const MOCK_VERIFIER = 'mock-verifier';

const json = (body: unknown) =>
	new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const form = (t: { key: string; secret: string }) =>
	new Response(`oauth_token=${t.key}&oauth_token_secret=${t.secret}&oauth_callback_confirmed=true`, {
		status: 200,
		headers: { 'content-type': 'text/plain' }
	});

/** Test-only failure injection: a given page of a listing answers with a given status. */
export interface MockFail {
	kind: 'collection' | 'wants';
	page: number;
	status: number;
}

/** Parses `<collection|wants>:<page>:<status>` (e.g. `collection:2:500`); anything else is ignored. */
export function parseMockFail(spec: string | null | undefined): MockFail | undefined {
	const m = /^(collection|wants):(\d{1,4}):([45]\d\d)$/.exec(spec ?? '');
	return m ? { kind: m[1] as MockFail['kind'], page: Number(m[2]), status: Number(m[3]) } : undefined;
}

/** Reads the test-only failure-injection header. Ignored unless mock mode is on. */
export function forcedMockFail(mockFlag: string | undefined, header: string | null): MockFail | undefined {
	return mockFlag === '1' ? parseMockFail(header) : undefined;
}

function paged(url: URL, key: 'releases' | 'wants', all: unknown[]) {
	const perPage = Math.max(1, Math.min(100, Number(url.searchParams.get('per_page')) || 50));
	const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
	const pages = Math.ceil(all.length / perPage);
	return json({
		pagination: { page, pages, per_page: perPage, items: all.length, urls: {} },
		[key]: all.slice((page - 1) * perPage, page * perPage)
	});
}

/**
 * `forceStatus` makes every call fail with that status (to simulate a revoked token); `fail` makes one
 * page of the collection or wantlist fail.
 */
export function createMockFetch(forceStatus?: number, fail?: MockFail): typeof fetch {
	return (async (input: string | URL | Request) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		if (forceStatus) return new Response('{}', { status: forceStatus });
		const listing = (kind: MockFail['kind']) =>
			fail?.kind === kind && fail.page === (Number(url.searchParams.get('page')) || 1);
		switch (url.pathname) {
			case '/oauth/request_token':
				return form(MOCK_REQUEST_TOKEN);
			case '/oauth/access_token':
				return form(MOCK_ACCESS_TOKEN);
			case '/oauth/identity':
				return json(identity);
			case `/users/${identity.username}`:
				return json(userMockuser);
			case `/users/${identity.username}/collection/folders`:
				return json(mockFolders);
			case `/users/${identity.username}/collection/folders/0/releases`:
				if (listing('collection')) return new Response('{}', { status: fail!.status });
				return paged(url, 'releases', mockCollection);
			case `/users/${identity.username}/wants`:
				if (listing('wants')) return new Response('{}', { status: fail!.status });
				return paged(url, 'wants', mockWants);
			case `/users/${identity.username}/collection/value`:
				return json(mockValue);
			default:
				return new Response('{}', { status: 404 });
		}
	}) as typeof fetch;
}

/** Reads the dev/test header that forces a failing status. Ignored unless mock mode is on. */
export function forcedMockStatus(mockFlag: string | undefined, header: string | null): number | undefined {
	if (mockFlag !== '1') return undefined;
	const n = Number(header);
	return Number.isInteger(n) && n >= 400 && n <= 599 ? n : undefined;
}
