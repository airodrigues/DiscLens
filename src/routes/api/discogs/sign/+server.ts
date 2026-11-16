import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { decrypt } from '../../../../lib/server/crypto';
import { getUserWithToken } from '../../../../lib/server/db/users';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { mockActive } from '../../../../lib/server/discogs/mock';
import { allowedRequest, signUrl, type DiscogsQuery } from '../../../../lib/server/discogs/sign';
import { guardedBody, noStore } from '../../../../lib/server/post-guard';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

const notAllowed = () => json({ error: 'not_allowed' }, { status: 400, ...noStore });

// Signs one allowlisted GET with the signed-in account's own token. The browser makes the Discogs call itself.
export const POST: RequestHandler = async ({ request, url, locals }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const b = guard.body as { path?: unknown; query?: unknown } | null | undefined;
	if (typeof b !== 'object' || b === null || typeof b.path !== 'string') return notAllowed();
	const rawQuery = b.query ?? {};
	if (typeof rawQuery !== 'object' || rawQuery === null || Array.isArray(rawQuery)) return notAllowed();
	const query: DiscogsQuery = {};
	for (const [k, v] of Object.entries(rawQuery)) {
		if (typeof v !== 'string' && typeof v !== 'number') return notAllowed();
		query[k] = v;
	}
	if (!allowedRequest(b.path, query, { username: user.username, currency: user.currency })) return notAllowed();
	const row = await getUserWithToken(env.DB, user.id);
	const denv = discogsEnv(url);
	// Mock mode only (localhost + DISCOGS_MOCK): seed users have no token, and the fixture route needs none.
	if (!row?.tokenEnc && !mockActive(denv)) return notAllowed();
	const token = row?.tokenEnc
		? (JSON.parse(await decrypt(row.tokenEnc, env.TOKEN_ENC_KEY, 'user-token')) as { key: string; secret: string })
		: undefined;
	return json({ url: await signUrl(denv, url.origin, b.path, query, token) }, noStore);
};
