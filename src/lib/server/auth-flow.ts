import type { Cookies } from '@sveltejs/kit';
import { decrypt, encrypt } from './crypto';
import { upsertUser } from './db/users';
import { accessToken, clientFor, requestToken, type DiscogsEnv, type TokenPair } from './discogs/client';
import { authFailureLine } from './log';
import { cookieOptions, createSession } from './session';

export const OAUTH_COOKIE = 'dl_oauth';
const OAUTH_COOKIE_SECONDS = 600;

/** Step 1: get a request token, remember it (encrypted) in dl_oauth, return where to send the browser. */
export async function beginLogin(env: DiscogsEnv, cookies: Cookies, callbackUrl: string): Promise<string> {
	const { key, secret, authorizeUrl } = await requestToken(env, callbackUrl);
	const sealed = await encrypt(JSON.stringify({ key, secret }), env.TOKEN_ENC_KEY, 'oauth-cookie');
	cookies.set(OAUTH_COOKIE, sealed, cookieOptions(OAUTH_COOKIE_SECONDS));
	return authorizeUrl;
}

/** Step 2: verify the returned token matches ours, exchange it, store the user and open a session. */
export async function completeLogin(
	env: DiscogsEnv,
	db: D1Database,
	cookies: Cookies,
	params: { oauthToken: string | null; verifier: string | null }
): Promise<boolean> {
	const sealed = cookies.get(OAUTH_COOKIE);
	cookies.delete(OAUTH_COOKIE, { path: cookieOptions(0).path });
	if (!sealed || !params.oauthToken || !params.verifier) return false;
	try {
		const request = JSON.parse(await decrypt(sealed, env.TOKEN_ENC_KEY, 'oauth-cookie')) as TokenPair;
		if (request.key !== params.oauthToken) return false;
		const access = await accessToken(env, request, params.verifier);
		const tokenEnc = await encrypt(JSON.stringify(access), env.TOKEN_ENC_KEY, 'user-token');
		const client = await clientFor(env, { tokenEnc });
		const { data: identity } = await client.get<{ id: number; username: string }>('/oauth/identity');
		const { data: profile } = await client.get<{ curr_abbr?: string }>(
			`/users/${encodeURIComponent(identity.username)}`
		);
		const currency = /^[A-Z]{3}$/.test(profile.curr_abbr ?? '') ? profile.curr_abbr! : 'USD';
		await upsertUser(db, { id: identity.id, username: identity.username, currency, tokenEnc });
		await createSession(db, identity.id, cookies);
		return true;
	} catch (err) {
		console.error(authFailureLine('callback', err));
		return false;
	}
}
