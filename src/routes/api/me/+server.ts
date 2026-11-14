import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { clientFor } from '../../../lib/server/discogs/client';
import { forcedMockStatus } from '../../../lib/server/discogs/mock';
import { getUserWithToken } from '../../../lib/server/db/users';
import { withDiscogsAuth } from '../../../lib/server/discogs-guard';
import type { RequestHandler } from './$types';

// Smallest authenticated Discogs call; also the testable path for revoked-token handling.
export const GET: RequestHandler = async ({ locals, cookies, request }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
	const row = await getUserWithToken(env.DB, locals.user.id);
	if (!row?.tokenEnc) return json({ error: 'not_connected' }, { status: 409 });
	const tokenEnc = row.tokenEnc;
	// Only honored by the mock transport (DISCOGS_MOCK=1); real Discogs ignores it entirely.
	const mockStatus = forcedMockStatus(env.DISCOGS_MOCK, request.headers.get('x-mock-discogs-status'));
	return withDiscogsAuth(env.DB, cookies, async () => {
		const client = await clientFor(env, { tokenEnc }, { mockStatus });
		const { data } = await client.get<{ username: string }>('/oauth/identity');
		return json({ username: data.username });
	});
};
