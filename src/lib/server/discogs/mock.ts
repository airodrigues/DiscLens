// Fixture-backed stand-in for api.discogs.com, used when DISCOGS_MOCK === '1' (e2e and local demos).
// The tokens below are fake, fixed strings.
import identity from './fixtures/identity.json';
import userMockuser from './fixtures/user-mockuser.json';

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

/** `forceStatus` makes every call fail with that status (to simulate a revoked token). */
export function createMockFetch(forceStatus?: number): typeof fetch {
	return (async (input: string | URL | Request) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		if (forceStatus) return new Response('{}', { status: forceStatus });
		switch (url.pathname) {
			case '/oauth/request_token':
				return form(MOCK_REQUEST_TOKEN);
			case '/oauth/access_token':
				return form(MOCK_ACCESS_TOKEN);
			case '/oauth/identity':
				return json(identity);
			case `/users/${identity.username}`:
				return json(userMockuser);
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
