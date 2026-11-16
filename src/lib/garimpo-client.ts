// The browser half of the Garimpo. The server signs each Discogs URL (it alone holds the consumer secret); the browser
// makes the GET, so Discogs sees the person's own address, and posts the raw answers back to be matched against the library.
import { resolve } from '$app/paths';
import { isBarcode } from './barcode';
import { fetchDiscogs } from './discogs-fetch';
import { isReconnectAnswer } from './reconnect';
import type { ReleaseDetail, ReleaseWithStatus, TrackLibraryAnswer } from './types';

/** `offline`: our own server could not be reached; the others are the short codes the Garimpo screen already words. */
export type GarimpoCode = 'offline' | 'rate_limited' | 'discogs_unavailable' | 'unauthorized' | 'reconnect_needed' | 'not_found' | 'no_token' | 'not_allowed' | 'unknown';

export class GarimpoError extends Error {
	code: GarimpoCode;
	constructor(code: GarimpoCode) {
		super(code);
		this.name = 'GarimpoError';
		this.code = code;
	}
}

type Query = Record<string, string | number>;

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

/** A request to our own server: a failure to get any answer means offline (or aborted, which passes through). */
async function ours(path: string, body: unknown, signal: AbortSignal | undefined, f: typeof fetch): Promise<Response> {
	try {
		return await f(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
	} catch (err) {
		if (isAbort(err)) throw err;
		throw new GarimpoError('offline');
	}
}

async function errorOf(res: Response): Promise<GarimpoError> {
	if (res.status === 401) return new GarimpoError('unauthorized');
	if (await isReconnectAnswer(res)) return new GarimpoError('reconnect_needed');
	const body = (await res.json().catch(() => ({}))) as { error?: string };
	const known: GarimpoCode[] = ['rate_limited', 'discogs_unavailable', 'not_found', 'no_token', 'not_allowed'];
	return new GarimpoError(known.find((c) => c === body.error) ?? 'unknown');
}

async function sign(path: string, query: Query, signal: AbortSignal | undefined, f: typeof fetch): Promise<string> {
	const res = await ours(resolve('/api/discogs/sign'), { path, query }, signal, f);
	if (!res.ok) throw await errorOf(res);
	return ((await res.json()) as { url: string }).url;
}

/**
 * One GET to Discogs (see fetchDiscogs). Status 0 is a network failure or the Discogs 429 (no CORS headers): while
 * online it reads as "rate limited". A 401 means the token is revoked.
 */
async function discogsGet(url: string, signal: AbortSignal | undefined, f: typeof fetch): Promise<{ status: number; body: unknown }> {
	const res = await fetchDiscogs(url, { signal, fetchImpl: f });
	if (res.status === 0) throw new GarimpoError(navigator.onLine ? 'rate_limited' : 'offline');
	if (res.status !== 200) return { status: res.status, body: null };
	return res.body === null ? { status: 502, body: null } : res;
}

/** A Discogs answer that is not 200 becomes the matching error; a 401 first tells our server, which flags the account for reconnecting (the session stays). */
async function failIfBad(status: number, route: string, signal: AbortSignal | undefined, f: typeof fetch): Promise<void> {
	if (status === 200) return;
	if (status === 401) {
		await ours(route, { status: 401 }, signal, f).catch(() => {});
		throw new GarimpoError('reconnect_needed');
	}
	throw new GarimpoError(status === 404 ? 'not_found' : status === 429 ? 'rate_limited' : 'discogs_unavailable');
}

async function match<T>(route: string, payload: unknown, signal: AbortSignal | undefined, f: typeof fetch): Promise<T> {
	const res = await ours(route, payload, signal, f);
	if (!res.ok) throw await errorOf(res);
	return (await res.json()) as T;
}

/** Garimpo search: up to 20 releases by name or barcode, each with its library status. */
export async function searchDiscogs(term: string, signal?: AbortSignal, f: typeof fetch = fetch): Promise<ReleaseWithStatus[]> {
	const route = resolve('/api/search/match');
	const query: Query = { type: 'release', per_page: 20, ...(isBarcode(term) ? { barcode: term } : { q: term }) };
	const url = await sign('/database/search', query, signal, f);
	const answer = await discogsGet(url, signal, f);
	await failIfBad(answer.status, route, signal, f);
	return match<ReleaseWithStatus[]>(route, { status: 200, body: answer.body }, signal, f);
}

/** Song search on Discogs: one page (50) of releases whose track list has the term, most owned first. */
export async function searchTracks(
	term: string,
	page: number,
	signal?: AbortSignal,
	f: typeof fetch = fetch
): Promise<{ results: ReleaseWithStatus[]; items: number; pages: number }> {
	const route = resolve('/api/search/match');
	const query: Query = { track: term, type: 'release', sort: 'have', sort_order: 'desc', per_page: 50, page };
	const answer = await discogsGet(await sign('/database/search', query, signal, f), signal, f);
	await failIfBad(answer.status, route, signal, f);
	const pagination = (answer.body as { pagination?: { items?: unknown; pages?: unknown } } | null)?.pagination;
	const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);
	const results = await match<ReleaseWithStatus[]>(route, { status: 200, body: answer.body }, signal, f);
	return { results, items: count(pagination?.items), pages: count(pagination?.pages) };
}

/** The user's own releases with a stored track title matching the term (one GET to our server; Discogs is not called). */
export async function libraryTracks(term: string, signal?: AbortSignal, f: typeof fetch = fetch): Promise<TrackLibraryAnswer> {
	let res: Response;
	try {
		res = await f(`${resolve('/api/search/tracks')}?q=${encodeURIComponent(term)}`, { signal });
	} catch (err) {
		if (isAbort(err)) throw err;
		throw new GarimpoError('offline');
	}
	if (!res.ok) throw await errorOf(res);
	return (await res.json()) as TrackLibraryAnswer;
}

/** The detail of a release: its price in `currency` (the user's) and, with a master, up to five other versions. */
export async function releaseDetail(id: number, currency: string, signal?: AbortSignal, f: typeof fetch = fetch): Promise<ReleaseDetail> {
	const route = resolve('/api/release/[id]/match', { id: String(id) });
	const release = await discogsGet(await sign(`/releases/${id}`, { curr_abbr: currency }, signal, f), signal, f);
	await failIfBad(release.status, route, signal, f);
	const masterId = (release.body as { master_id?: unknown } | null)?.master_id;
	let versions: unknown = null;
	if (typeof masterId === 'number' && Number.isInteger(masterId) && masterId > 0) {
		// "Other versions" is a nice-to-have: the release itself still answers without it (but a revoked token still counts).
		try {
			const v = await discogsGet(await sign(`/masters/${masterId}/versions`, { per_page: 5 }, signal, f), signal, f);
			if (v.status === 401) await failIfBad(401, route, signal, f);
			if (v.status === 200) versions = v.body;
		} catch (err) {
			if (isAbort(err) || (err instanceof GarimpoError && err.code === 'reconnect_needed')) throw err;
		}
	}
	return match<ReleaseDetail>(route, { release: release.body, versions, currency }, signal, f);
}
