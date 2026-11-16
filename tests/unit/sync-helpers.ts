// Test stand-in for the browser half of the sync: asks for the step's URLs, answers each one from a Discogs client
// (the fixture-backed one), and hands the answers back, as src/lib/sync-core.ts does with fetch.
import { DiscogsError, type DiscogsClient } from '../../src/lib/server/discogs/client';
import type { DiscogsQuery } from '../../src/lib/server/discogs/sign';
import { applySyncResponses, nextSyncRequests, SyncBusyError, type SyncProgress, type SyncResponse } from '../../src/lib/server/sync';
import type { User } from '../../src/lib/types';

const BASE = 'https://api.discogs.com';

/** The signer used by tests: no signature, just the URL a real one would sign. */
export const plainSigner = async (path: string, query: DiscogsQuery) => `${BASE}${path}${Object.keys(query).length ? `?${new URLSearchParams(query as Record<string, string>)}` : ''}`;

/** Calls the client for one URL; a DiscogsError becomes its status, any other failure a network error (status 0). */
export async function answer(client: DiscogsClient, url: string): Promise<SyncResponse> {
	const u = new URL(url);
	const query: Record<string, string | number> = {};
	for (const [k, v] of u.searchParams) query[k] = /^\d+$/.test(v) ? Number(v) : v;
	try {
		return { status: 200, body: (await client.get<unknown>(u.pathname, Object.keys(query).length ? query : undefined)).data };
	} catch (err) {
		return { status: err instanceof DiscogsError ? err.status : 0, body: null };
	}
}

/** One whole step (next + the Discogs calls + apply), like the old single-request runSyncStep. */
export async function runSyncStep(db: D1Database, client: DiscogsClient, user: User, nowMs?: number): Promise<SyncProgress> {
	const next = await nextSyncRequests(db, user, plainSigner, nowMs);
	if (next === 'busy') throw new SyncBusyError();
	const responses: SyncResponse[] = [];
	for (const url of next.urls) responses.push(await answer(client, url));
	return applySyncResponses(db, user, next, responses, nowMs);
}
