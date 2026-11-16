import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { isSameOrigin } from '../../../../lib/server/origin';
import { badRequest, noStore, readCapped } from '../../../../lib/server/post-guard';
import { flagReconnect, RECONNECT_BODY } from '../../../../lib/server/db/users';
import { applySyncResponses, SyncBusyError, type SyncPhase, type SyncResponse } from '../../../../lib/server/sync';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

/** A collection page of 100 items is well under this; anything bigger is not a Discogs answer. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const PHASES: SyncPhase[] = ['folders', 'collection', 'wants', 'value'];

// Takes the raw Discogs answers the browser fetched for the step /api/sync/next handed out, validates and stores them.
export const POST: RequestHandler = async ({ locals, request, url }) => {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const text = await readCapped(request, MAX_BODY_BYTES);
	if (text === null) return json({ error: 'too_large' }, { status: 413 });
	let body: { phase?: unknown; page?: unknown; token?: unknown; responses?: unknown } | null;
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
		typeof body.token !== 'string' ||
		!body.token ||
		!Array.isArray(body.responses) ||
		body.responses.length > 2 ||
		!body.responses.every((r) => typeof r === 'object' && r !== null && Number.isInteger((r as SyncResponse).status))
	)
		return badRequest();
	try {
		const progress = await applySyncResponses(
			env.DB,
			user,
			{ phase: body.phase as SyncPhase, page: body.page as number, token: body.token },
			body.responses as SyncResponse[]
		);
		if (progress.error === 'unauthorized') {
			// The browser inferred a refused token: flag the account, keep the session (a reconnect swaps the token
			// into this same account and keeps its history). 403, because a 401 here means "no session".
			await flagReconnect(env.DB, user.id);
			return json(RECONNECT_BODY, { status: 403 });
		}
		return json(progress, noStore);
	} catch (err) {
		if (err instanceof SyncBusyError) return json({ error: 'busy' }, { status: 409 });
		throw err;
	}
};
