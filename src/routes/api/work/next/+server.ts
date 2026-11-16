import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { decrypt } from '../../../../lib/server/crypto';
import { getUserWithToken } from '../../../../lib/server/db/users';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { mockActive } from '../../../../lib/server/discogs/mock';
import { signUrl } from '../../../../lib/server/discogs/sign';
import { isSameOrigin } from '../../../../lib/server/origin';
import { noStore } from '../../../../lib/server/post-guard';
import { apiUser } from '../../../../lib/server/require-user';
import { MAX_IDLE_MS, nextWork } from '../../../../lib/server/work';
import type { RequestHandler } from './$types';

// Up to 5 due background tasks (a country or a price), each with a signed /releases/{id} URL; the browser calls Discogs
// and posts the answers to /api/work/done. An empty list means nothing is due; `nextAt` is when to ask again.
export const POST: RequestHandler = async ({ locals, cookies, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const denv = discogsEnv(url);
	// Local mock mode only: the fixtures would answer for every seed user and move data the other e2e specs read, so the
	// worker stays idle unless the test opts in with the dl_work=1 cookie (never honored outside mock mode, i.e. in production).
	const idle = () => json({ tasks: [], nextAt: new Date(Date.now() + MAX_IDLE_MS).toISOString() }, noStore);
	if (mockActive(denv) && cookies.get('dl_work') !== '1') return idle();
	const row = await getUserWithToken(env.DB, user.id);
	// Seed users (dev only) have no token: nothing to fetch with, except against the local mock. A flagged account
	// (Discogs refused its token) has nothing to fetch with either, until the person reconnects.
	if ((!row?.tokenEnc && !mockActive(denv)) || row?.reconnectNeeded) return idle();
	const token = row?.tokenEnc
		? (JSON.parse(await decrypt(row.tokenEnc, env.TOKEN_ENC_KEY, 'user-token')) as { key: string; secret: string })
		: undefined;
	// A client that sends ?tracks=1 reads track titles; an older cached one would never settle them, so it is not offered that work.
	const withTracks = url.searchParams.get('tracks') === '1';
	return json(await nextWork(env.DB, user, (path, query) => signUrl(denv, url.origin, path, query, token), undefined, undefined, withTracks), noStore);
};
