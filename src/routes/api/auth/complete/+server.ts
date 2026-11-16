import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { clearRequestToken, openAccount, parseIdentity, parseTokenPair, readRequestToken } from '../../../../lib/server/auth-flow';
import { badRequest, guardedBody, noStore } from '../../../../lib/server/post-guard';
import type { RequestHandler } from './$types';

// Step 5: opens the account and the session. The dl_oauth cookie is consumed, so a login completes once.
export const POST: RequestHandler = async ({ request, url, cookies, locals }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const pending = await readRequestToken(env.TOKEN_ENC_KEY, cookies);
	if (!pending) return badRequest();
	clearRequestToken(cookies);
	const b = (typeof guard.body === 'object' && guard.body !== null ? guard.body : {}) as Record<string, unknown>;
	const token = parseTokenPair(b);
	const identity = parseIdentity(b.identity);
	if (!token || !identity) return badRequest();
	await openAccount(env.DB, env.TOKEN_ENC_KEY, cookies, token, identity, locals.user);
	return json({ ok: true }, noStore);
};
