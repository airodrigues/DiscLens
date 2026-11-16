import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { redeemDeviceCode } from '../../../../lib/server/db/accounts';
import { guardedBody } from '../../../../lib/server/post-guard';
import { createSession, destroySession } from '../../../../lib/server/session';
import type { RequestHandler } from './$types';

// Anyone may try a code (that is the point); the per-address and global failure limits in redeemDeviceCode bound guessing.
export const POST: RequestHandler = async ({ request, url, cookies }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const body = guard.body as { code?: unknown } | null | undefined;
	const code = typeof body === 'object' && body !== null && typeof body.code === 'string' ? body.code.trim() : '';
	// Failures are also counted per address (a fixed key when the header is missing, i.e. locally).
	const result = await redeemDeviceCode(env.DB, code, new Date(), request.headers.get('cf-connecting-ip') ?? 'local');
	if (result === 'rate_limited') return json({ error: 'rate_limited' }, { status: 429 });
	if (result === 'invalid') return json({ error: 'invalid' }, { status: 400 });
	// A device that was already signed in leaves that session behind otherwise (it would live for a year).
	await destroySession(env.DB, cookies);
	await createSession(env.DB, result, cookies);
	return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
};
