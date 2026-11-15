import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { getUserWithToken } from '../../../../lib/server/db/users';
import { clientFor } from '../../../../lib/server/discogs/client';
import { forcedMockFail, forcedMockStatus } from '../../../../lib/server/discogs/mock';
import { isSameOrigin } from '../../../../lib/server/origin';
import { discogsEnv } from '../../../../lib/server/discogs-env';
import { destroySession } from '../../../../lib/server/session';
import { runSyncStep, SyncBusyError } from '../../../../lib/server/sync';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

// One Discogs call per request; the Settings page calls this in a loop until the phase is `done`.
export const POST: RequestHandler = async ({ locals, cookies, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const row = await getUserWithToken(env.DB, user.id);
	// Dev-fallback users (seed data) have no Discogs token to sync with.
	if (!row?.tokenEnc) return json({ error: 'no_token' }, { status: 409 });
	// Test-only failure injection; only honored in mock mode (DISCOGS_MOCK=1).
	const denv = discogsEnv(url);
	const mockFail = forcedMockFail(denv.DISCOGS_MOCK, request.headers.get('x-mock-discogs-fail'));
	const mockStatus = forcedMockStatus(denv.DISCOGS_MOCK, request.headers.get('x-mock-discogs-status'));
	const client = await clientFor(denv, { tokenEnc: row.tokenEnc }, { mockFail, mockStatus });
	try {
		const progress = await runSyncStep(env.DB, client, user);
		if (progress.error === 'unauthorized') {
			// Same outcome as withDiscogsAuth (revoked token ends the session), but as JSON: this is a
			// fetch endpoint, so the page navigates to the landing URL with ?auth=expired itself.
			await destroySession(env.DB, cookies);
			return json({ error: 'unauthorized' }, { status: 401 });
		}
		return json(progress);
	} catch (err) {
		if (err instanceof SyncBusyError) return json({ error: 'busy' }, { status: 409 });
		throw err;
	}
};
