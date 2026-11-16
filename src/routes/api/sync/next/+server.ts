import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { decrypt } from '../../../../lib/server/crypto';
import { getUserWithToken, RECONNECT_BODY } from '../../../../lib/server/db/users';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { signUrl } from '../../../../lib/server/discogs/sign';
import { isSameOrigin } from '../../../../lib/server/origin';
import { noStore } from '../../../../lib/server/post-guard';
import { apiUser } from '../../../../lib/server/require-user';
import { nextSyncRequests } from '../../../../lib/server/sync';
import type { RequestHandler } from './$types';

// Claims the next sync step and hands out its signed Discogs URLs; the browser calls Discogs and posts the answers to /api/sync/step.
export const POST: RequestHandler = async ({ locals, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const row = await getUserWithToken(env.DB, user.id);
	// Dev-fallback users (seed data) have no Discogs token to sync with.
	if (!row?.tokenEnc) return json({ error: 'no_token' }, { status: 409 });
	// Discogs refused the token earlier: nothing to fetch with until the person reconnects.
	if (row.reconnectNeeded) return json(RECONNECT_BODY, { status: 403 });
	const token = JSON.parse(await decrypt(row.tokenEnc, env.TOKEN_ENC_KEY, 'user-token')) as { key: string; secret: string };
	const denv = discogsEnv(url);
	const next = await nextSyncRequests(env.DB, user, (path, query) => signUrl(denv, url.origin, path, query, token));
	if (next === 'busy') return json({ error: 'busy' }, { status: 409 });
	return json(next, noStore);
};
