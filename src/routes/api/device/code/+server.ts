import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { issueDeviceCode } from '../../../../lib/server/db/accounts';
import { isSameOrigin } from '../../../../lib/server/origin';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

// A logged-in user gets a 6-digit code that signs another device into the same account (valid 10 minutes, once).
export const POST: RequestHandler = async ({ locals, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	return json(await issueDeviceCode(env.DB, user.id), { headers: { 'cache-control': 'no-store' } });
};
