import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { redeemDeviceCode } from '../../../../lib/server/db/accounts';
import { isSameOrigin } from '../../../../lib/server/origin';
import { createSession } from '../../../../lib/server/session';
import type { RequestHandler } from './$types';

// Anyone may try a code (that is the point); the global failure limit in redeemDeviceCode bounds guessing.
export const POST: RequestHandler = async ({ request, url, cookies }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	let code = '';
	try {
		const body = (await request.json()) as { code?: unknown };
		if (typeof body.code === 'string') code = body.code.trim();
	} catch {
		// not JSON: stays an invalid code
	}
	const result = await redeemDeviceCode(env.DB, code);
	if (result === 'rate_limited') return json({ error: 'rate_limited' }, { status: 429 });
	if (result === 'invalid') return json({ error: 'invalid' }, { status: 400 });
	await createSession(env.DB, result, cookies);
	return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
};
