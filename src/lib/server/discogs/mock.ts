// Fixture-backed stand-in for api.discogs.com, used when DISCOGS_MOCK === '1' (e2e and local demos).
// The tokens below are fake, fixed strings.
import { normalizeText } from '../../text';

// The fixtures weigh about 216 KB and only mock mode (local runs, tests) reads them: they are loaded with a dynamic
// import() the first time a mock call needs them, never at module load.
const loadFixtures = () =>
	Promise.all([
		import('./fixtures/identity.json'),
		import('./fixtures/user-mockuser.json'),
		import('./fixtures/mockuser-collection.json'),
		import('./fixtures/mockuser-wants.json'),
		import('./fixtures/mockuser-folders.json'),
		import('./fixtures/mockuser-value.json'),
		import('./fixtures/search.json'),
		import('./fixtures/releases.json'),
		import('./fixtures/master-versions.json')
	]).then(([identity, userMockuser, collection, wants, folders, value, search, releases, versions]) => ({
		identity: identity.default,
		userMockuser: userMockuser.default,
		mockCollection: collection.default as unknown[],
		mockWants: wants.default as unknown[],
		mockFolders: folders.default,
		mockValue: value.default,
		searchFixtures: search.default,
		releaseFixtures: releases.default as Record<string, unknown>,
		masterVersions: versions.default as Record<string, unknown[]>
	}));
type Fixtures = Awaited<ReturnType<typeof loadFixtures>>;
let fixtures: Promise<Fixtures> | undefined;

/** Hosts where the dev/test fakes (mock Discogs, dev user) may be honored: a developer's own machine only. */
export function isLocalHost(hostname: string): boolean {
	return hostname === 'localhost' || hostname === '127.0.0.1';
}

/**
 * Mock mode needs two things, so a stray DISCOGS_MOCK in a deployed environment does nothing: the flag itself and
 * ALLOW_MOCK=1. The app Worker derives ALLOW_MOCK from the request host (see discogsEnv); the cron Worker has no
 * request, so it only has the variable (tests set it, wrangler.jsonc never does).
 */
export function mockActive(env: { DISCOGS_MOCK?: string; ALLOW_MOCK?: string }): boolean {
	return env.DISCOGS_MOCK === '1' && env.ALLOW_MOCK === '1';
}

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

/**
 * Test-only failure injection: a given page of a listing answers with a given status. The search, release and
 * versions kinds fail every call to that endpoint (write them as e.g. `versions:1:500`).
 */
export interface MockFail {
	kind: 'collection' | 'wants' | 'search' | 'release' | 'versions';
	page: number;
	status: number;
}

/** Parses `<collection|wants|search|release|versions>:<page>:<status>` (e.g. `collection:2:500`); anything else is ignored. */
export function parseMockFail(spec: string | null | undefined): MockFail | undefined {
	const m = /^(collection|wants|search|release|versions):(\d{1,4}):([45]\d\d)$/.exec(spec ?? '');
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

const MOCK_COUNTRIES = ['Brazil', 'UK', 'US', 'Germany', 'Japan', 'France'];

/**
 * A release with no fixture still answers in the id range of the mock user's library (500000-699999), with
 * numbers derived from the id so repeated runs agree; any other unknown id stays a 404.
 */
function generatedRelease(id: number) {
	if (id < 500_000 || id > 699_999) return undefined;
	return {
		id,
		title: `Mock release ${id}`,
		country: MOCK_COUNTRIES[id % MOCK_COUNTRIES.length],
		lowest_price: ((id * 37) % 9000) / 10 + 5,
		num_for_sale: id % 17,
		tracklist: [
			{ type_: 'track', position: 'A', title: `Track ${id} A` },
			{ type_: 'track', position: 'B', title: `Track ${id} B` }
		]
	};
}

/** Search, release and master-version endpoints, backed by the search/releases/master-versions fixtures. */
function catalog(url: URL, fail: MockFail | undefined, fx: Fixtures): Response | undefined {
	const { searchFixtures, releaseFixtures, masterVersions } = fx;
	const failing = (kind: MockFail['kind']) => (fail?.kind === kind ? new Response('{}', { status: fail.status }) : undefined);
	if (url.pathname === '/database/search') {
		const failed = failing('search');
		if (failed) return failed;
		const track = url.searchParams.get('track');
		if (track !== null) {
			const t = normalizeText(track);
			const all = searchFixtures.tracks.find((e) => t.includes(e.match))?.results ?? [];
			const perPage = Math.max(1, Math.min(100, Number(url.searchParams.get('per_page')) || 50));
			const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
			return json({
				pagination: { page, pages: Math.ceil(all.length / perPage), per_page: perPage, items: all.length, urls: {} },
				results: all.slice((page - 1) * perPage, page * perPage)
			});
		}
		const barcode = url.searchParams.get('barcode');
		const q = normalizeText(url.searchParams.get('q') ?? '');
		const results = barcode
			? ((searchFixtures.barcodes as Record<string, unknown[]>)[barcode] ?? [])
			: (searchFixtures.queries.find((e) => q.includes(e.match))?.results ?? []);
		return json({ pagination: { page: 1, pages: 1, per_page: 20, items: results.length, urls: {} }, results });
	}
	const release = /^\/releases\/(\d+)$/.exec(url.pathname);
	if (release) {
		const failed = failing('release');
		if (failed) return failed;
		const body = releaseFixtures[release[1]] ?? generatedRelease(Number(release[1]));
		return body ? json(body) : new Response('{}', { status: 404 });
	}
	const versions = /^\/masters\/(\d+)\/versions$/.exec(url.pathname);
	if (versions) {
		const failed = failing('versions');
		if (failed) return failed;
		const list = masterVersions[versions[1]] ?? [];
		const perPage = Number(url.searchParams.get('per_page')) || 50;
		return json({ pagination: { page: 1, pages: 1, per_page: perPage, items: list.length, urls: {} }, versions: list.slice(0, perPage) });
	}
	return undefined;
}

/**
 * `forceStatus` makes every call fail with that status (to simulate a revoked token); `fail` makes one
 * page of the collection or wantlist fail.
 */
export function createMockFetch(forceStatus?: number, fail?: MockFail): typeof fetch {
	return (async (input: string | URL | Request) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		if (forceStatus) return new Response('{}', { status: forceStatus });
		const fx = await (fixtures ??= loadFixtures());
		const { identity, userMockuser, mockCollection, mockWants, mockFolders, mockValue } = fx;
		const listing = (kind: MockFail['kind']) =>
			fail?.kind === kind && fail.page === (Number(url.searchParams.get('page')) || 1);
		switch (url.pathname) {
			case '/':
				// The public root: the browser probes it to tell a revoked token from a network failure (see discogs-fetch.ts).
				return json({ hello: 'Welcome to the Discogs API (mock).' });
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
				return catalog(url, fail, fx) ?? new Response('{}', { status: 404 });
		}
	}) as typeof fetch;
}

/** Reads the dev/test header that forces a failing status. Ignored unless mock mode is on. */
export function forcedMockStatus(mockFlag: string | undefined, header: string | null): number | undefined {
	if (mockFlag !== '1') return undefined;
	const n = Number(header);
	return Number.isInteger(n) && n >= 400 && n <= 599 ? n : undefined;
}

/** Answers one api.discogs.com-style URL from the fixtures (used by the local __mock/discogs route). */
export function answerMockUrl(url: URL): Promise<Response> {
	return createMockFetch()(url);
}
