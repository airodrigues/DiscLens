// The one browser-side way to call Discogs with a signed URL. A bare GET (no custom headers: no preflight).
//
// Discogs answers 401 (bad or revoked token) and 429 (rate limit) WITHOUT Access-Control-Allow-Origin, so the browser
// only sees a rejected fetch for both. To tell them apart, a rejection while online is followed by ONE public,
// unauthenticated GET of the API root: if the root answers, Discogs is reachable and the token is the problem (401);
// if it fails too, it is the network or the rate limit (status 0: callers pause 60 s).

export interface DiscogsAnswer {
	status: number;
	body: unknown;
}

const REAL_ROOT = 'https://api.discogs.com/';
const MOCK_MARK = '/__mock/discogs/';

/** The public root to probe for a signed URL: the mock root for a local mock URL, the real API root otherwise. */
export function probeUrlFor(url: string): string {
	const i = url.indexOf(MOCK_MARK);
	return i >= 0 ? url.slice(0, i + MOCK_MARK.length) : REAL_ROOT;
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';
const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

export async function fetchDiscogs(
	url: string,
	opts: { signal?: AbortSignal; fetchImpl?: typeof fetch; probeUrl?: string } = {}
): Promise<DiscogsAnswer> {
	const f = opts.fetchImpl ?? ((input, init) => fetch(input, init));
	let res: Response;
	try {
		res = await f(url, { signal: opts.signal });
	} catch (err) {
		if (isAbort(err)) throw err;
		if (!online()) return { status: 0, body: null };
		try {
			const probe = await f(opts.probeUrl ?? probeUrlFor(url), { signal: opts.signal });
			await probe.body?.cancel().catch(() => {});
			if (probe.status >= 200 && probe.status < 300) return { status: 401, body: null };
		} catch (e) {
			if (isAbort(e)) throw e;
		}
		return { status: 0, body: null };
	}
	let path = '';
	try {
		path = new URL(url).pathname;
	} catch {
		/* relative or odd URL: treat as JSON */
	}
	if (path.endsWith('/oauth/request_token') || path.endsWith('/oauth/access_token')) return { status: res.status, body: await res.text().catch(() => null) };
	return { status: res.status, body: await res.json().catch(() => null) };
}
