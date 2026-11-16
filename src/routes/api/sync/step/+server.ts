import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { getUserWithToken } from '../../../../lib/server/db/users';
import { isSameOrigin } from '../../../../lib/server/origin';
import { badRequest, noStore } from '../../../../lib/server/post-guard';
import { destroySession } from '../../../../lib/server/session';
import { applySyncResponses, SyncBusyError, type SyncPhase, type SyncResponse } from '../../../../lib/server/sync';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

/** A collection page of 100 items is well under this; anything bigger is not a Discogs answer. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const PHASES: SyncPhase[] = ['folders', 'collection', 'wants', 'value'];

// Takes the raw Discogs answers the browser fetched for the step /api/sync/next handed out, validates and stores them.
export const POST: RequestHandler = async ({ locals, cookies, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const row = await getUserWithToken(env.DB, user.id);
	if (!row?.tokenEnc) return json({ error: 'no_token' }, { status: 409 });
	if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return json({ error: 'too_large' }, { status: 413 });
	const text = await request.text();
	if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return json({ error: 'too_large' }, { status: 413 });
	let body: { phase?: unknown; page?: unknown; responses?: unknown } | null;
	try {
		body = JSON.parse(text);
	} catch {
		return badRequest();
	}
	if (
		typeof body !== 'object' ||
		body === null ||
		!PHASES.includes(body.phase as SyncPhase) ||
		!Number.isInteger(body.page) ||
		!Array.isArray(body.responses) ||
		body.responses.length > 2 ||
		!body.responses.every((r) => typeof r === 'object' && r !== null && Number.isInteger((r as SyncResponse).status))
	)
		return badRequest();
	try {
		const progress = await applySyncResponses(
			env.DB,
			user,
			{ phase: body.phase as SyncPhase, page: body.page as number },
			body.responses as SyncResponse[]
		);
		if (progress.error === 'unauthorized') {
			// Same outcome as withDiscogsAuth (revoked token ends the session), but as JSON: this is a
			// fetch endpoint, so the page navigates to the landing URL with ?auth=expired itself.
			await destroySession(env.DB, cookies);
			return json({ error: 'unauthorized' }, { status: 401 });
		}
		return json(progress, noStore);
	} catch (err) {
		if (err instanceof SyncBusyError) return json({ error: 'busy' }, { status: 409 });
		throw err;
	}
};
