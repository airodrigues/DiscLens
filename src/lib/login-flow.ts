// The browser half of the Discogs login. The server signs each Discogs URL (it alone holds the consumer secret); the
// browser makes the GET, so Discogs sees the person's own address, and hands the answers back to the server.
import { resolve } from '$app/paths';
import { fetchDiscogs } from './discogs-fetch';
import { href } from './i18n';

type Fetch = typeof fetch;

class LoginError extends Error {}

async function post<T>(f: Fetch, path: string, body: unknown): Promise<T> {
	const res = await f(resolve(path as '/'), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (!res.ok) throw new LoginError(path);
	return (await res.json()) as T;
}

// A bare GET: no custom headers, so the browser sends no preflight (which would count against Discogs' limit).
// Anything but a 200 (a bad token and a rate limit included) fails the login. Token endpoints answer text, the rest JSON.
async function discogsGet(f: Fetch, url: string): Promise<unknown> {
	const res = await fetchDiscogs(url, { fetchImpl: f });
	if (res.status !== 200 || res.body === null) throw new LoginError('discogs');
	return res.body;
}

function tokenFrom(text: string): { key: string; secret: string } {
	const p = new URLSearchParams(text);
	const key = p.get('oauth_token');
	const secret = p.get('oauth_token_secret');
	if (!key || !secret) throw new LoginError('token');
	return { key, secret };
}

const failed = () => location.assign(`${href('/')}?auth=error`);

/** Asks the server for a signed request_token URL, calls Discogs, and goes to the authorize page. */
export async function startLogin(fetchImpl: Fetch = fetch): Promise<void> {
	try {
		const { url } = await post<{ url: string }>(fetchImpl, '/api/auth/request', {});
		const pair = tokenFrom(String(await discogsGet(fetchImpl, url)));
		const { authorizeUrl } = await post<{ authorizeUrl: string }>(fetchImpl, '/api/auth/request-done', pair);
		location.assign(authorizeUrl);
	} catch {
		failed();
	}
}

/** Runs the steps after Discogs sends the person back. Any failure leaves for the landing page with `?auth=error`. */
export async function finishLogin(params: URLSearchParams, fetchImpl: Fetch = fetch): Promise<'ok' | 'error'> {
	try {
		const oauthToken = params.get('oauth_token');
		const verifier = params.get('oauth_verifier');
		if (!oauthToken || !verifier) throw new LoginError('params');
		const access = await post<{ url: string }>(fetchImpl, '/api/auth/access', { oauthToken, verifier });
		const token = tokenFrom(String(await discogsGet(fetchImpl, access.url)));
		const ident = await post<{ url: string }>(fetchImpl, '/api/auth/identity', token);
		const identity = (await discogsGet(fetchImpl, ident.url)) as { id: number; username: string };
		await post(fetchImpl, '/api/auth/complete', { ...token, identity: { id: identity.id, username: identity.username } });
		// The session exists now. Reading the profile (currency) is best effort: any failure here is silent and the flow
		// still goes on to the first sync (the currency stays as it is until the next sync).
		try {
			const sign = await post<{ url: string }>(fetchImpl, '/api/discogs/sign', {
				path: `/users/${encodeURIComponent(identity.username)}`,
				query: {}
			});
			const user = await discogsGet(fetchImpl, sign.url);
			await post(fetchImpl, '/api/auth/profile', { user });
		} catch {
			// ignored on purpose
		}
	} catch {
		failed();
		return 'error';
	}
	location.assign(`${href('/settings')}?sync=1`);
	return 'ok';
}
