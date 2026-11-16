// The one browser-side way to call Discogs with a signed URL. A bare GET (no custom headers: no preflight).
//
// Discogs answers 401 (bad or revoked token) and 429 (rate limit) WITHOUT Access-Control-Allow-Origin, so the browser
// only sees a rejected fetch for both. To tell them apart, a rejection while online is followed by ONE public,
// unauthenticated GET of the API root: if the root answers, Discogs is reachable and the token is the problem (401);
// if it fails too, it is the network or the rate limit (status 0: callers pause 60 s).
//
// A 429 or a 5xx also lacks CORS headers while the anonymous probe (separate limit) still answers, so ONE such failure is
// not proof of a bad token. The first failure of a call is only a suspicion (reported as status 0: callers pause); the
// same call (path and query, OAuth params aside) failing again at least 60 s after the last counted failure, with the
// probe still healthy, is another strike, and `strikes` of them (2 by default, 3 for the background worker) read as 401.
// A call with `suspect: false` (the worker) never takes part in that count. Any success clears every suspicion, and one not repeated within five minutes is forgotten. State is per tab.
//
// Every call made here (probes included) is also logged, so the sync, the Garimpo and the background worker of one tab
// share a single budget under the Discogs limit of 60 calls a minute (see discogsCallsInLastMinute).

export interface DiscogsAnswer {
	status: number;
	body: unknown;
	/** Status 0 only: the public root answered after the failure, so Discogs is reachable (a 429, a 5xx or a refused token). */
	probeOk?: boolean;
}

export interface FetchDiscogsOptions {
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	probeUrl?: string;
	/** Failures (at least 60 s apart) of one call that read as a revoked token. Default 2. */
	strikes?: number;
	now?: () => number;
	/** False: the call never records or advances a suspicion (the background worker; its failures are judged by its own rounds). Default true. */
	suspect?: boolean;
}

const REAL_ROOT = 'https://api.discogs.com/';
const MOCK_MARK = '/__mock/discogs/';
const WINDOW_MS = 60_000;
/** The least time between two counted failures of the same call. */
const SUSPECT_GAP_MS = 60_000;
/** A suspicion not repeated within this long is forgotten. */
const SUSPECT_TTL_MS = 5 * 60_000;

/** The public root to probe for a signed URL: the mock root for a local mock URL, the real API root otherwise. */
export function probeUrlFor(url: string): string {
	const i = url.indexOf(MOCK_MARK);
	return i >= 0 ? url.slice(0, i + MOCK_MARK.length) : REAL_ROOT;
}

const suspected = new Map<string, { count: number; at: number }>();
/** Forgets every suspicion (tests, and the start of a new login). */
export function resetAuthSuspicion() {
	suspected.clear();
}

const calls: number[] = [];
const prune = (t: number) => {
	while (calls.length && calls[0] <= t - WINDOW_MS) calls.shift();
};
/** How many Discogs calls (probes included) this tab made in the last 60 s. */
export function discogsCallsInLastMinute(t: number = Date.now()): number {
	prune(t);
	return calls.length;
}
/** Waits until this tab's calls in the last minute are below `limit` (the sync uses it, so it never starts a burst on top of the worker's). */
export async function waitForRoom(
	limit: number,
	o: { signal?: AbortSignal; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}
): Promise<void> {
	const now = o.now ?? Date.now;
	const sleep =
		o.sleep ??
		((ms: number) =>
			new Promise<void>((resolve) => {
				const done = () => {
					clearTimeout(timer);
					o.signal?.removeEventListener('abort', done);
					resolve();
				};
				const timer = setTimeout(done, ms);
				o.signal?.addEventListener('abort', done, { once: true });
			}));
	for (;;) {
		if (o.signal?.aborted) return;
		const t = now();
		if (discogsCallsInLastMinute(t) < limit) return;
		await sleep(Math.max(50, calls[0] + WINDOW_MS - t + 5));
	}
}
/** Empties the call log (tests). */
export function resetDiscogsCalls() {
	calls.length = 0;
}

/** Path plus query without the OAuth parameters, so a repeated call is recognised but different searches never share a key. */
const keyOf = (url: string) => {
	try {
		const u = new URL(url);
		const params = [...u.searchParams].filter(([k]) => !k.startsWith('oauth_')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return u.pathname + '?' + new URLSearchParams(params).toString();
	} catch {
		return url.split('?')[0];
	}
};

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';
const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

export async function fetchDiscogs(url: string, opts: FetchDiscogsOptions = {}): Promise<DiscogsAnswer> {
	const now = opts.now ?? Date.now;
	const raw = opts.fetchImpl ?? ((input, init) => fetch(input, init));
	const f: typeof fetch = (input, init) => {
		const t = now();
		prune(t);
		calls.push(t);
		return raw(input, init);
	};
	let res: Response;
	try {
		res = await f(url, { signal: opts.signal });
	} catch (err) {
		if (isAbort(err)) throw err;
		if (!online()) return { status: 0, body: null };
		try {
			const probe = await f(opts.probeUrl ?? probeUrlFor(url), { signal: opts.signal });
			await probe.body?.cancel().catch(() => {});
			if (probe.status >= 200 && probe.status < 300) {
				if (opts.suspect === false) return { status: 0, body: null, probeOk: true };
				const key = keyOf(url);
				const t = now();
				let s = suspected.get(key);
				if (s && t - s.at > SUSPECT_TTL_MS) s = undefined;
				if (!s) suspected.set(key, { count: 1, at: t });
				else if (t - s.at >= SUSPECT_GAP_MS) {
					s.count++;
					s.at = t;
					if (s.count >= (opts.strikes ?? 2)) {
						suspected.delete(key);
						return { status: 401, body: null };
					}
				}
				return { status: 0, body: null, probeOk: true };
			}
		} catch (e) {
			if (isAbort(e)) throw e;
		}
		return { status: 0, body: null };
	}
	suspected.clear();
	let path = '';
	try {
		path = new URL(url).pathname;
	} catch {
		/* relative or odd URL: treat as JSON */
	}
	if (path.endsWith('/oauth/request_token') || path.endsWith('/oauth/access_token')) return { status: res.status, body: await res.text().catch(() => null) };
	return { status: res.status, body: await res.json().catch(() => null) };
}
