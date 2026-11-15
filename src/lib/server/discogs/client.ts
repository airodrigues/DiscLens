// The only module that talks to api.discogs.com. Relative imports only: a separate cron Worker
// imports this folder, so bindings arrive as parameters, never via $app/* or cloudflare:workers.
import { decrypt } from '../crypto';
import { MOCK_VERIFIER, createMockFetch, mockActive, type MockFail } from './mock';

export const USER_AGENT = 'DiscLens/1.0 +https://toolcraftweb.com/disclens';
const BASE = 'https://api.discogs.com';
const AUTHORIZE_URL = 'https://www.discogs.com/oauth/authorize';
const RETRY_WAIT_MS = 2000;
const MAX_RETRIES = 2;

export interface DiscogsEnv {
	DISCOGS_CONSUMER_KEY: string;
	DISCOGS_CONSUMER_SECRET: string;
	TOKEN_ENC_KEY: string;
	DISCOGS_MOCK?: string;
	/** Mock mode also needs this to be '1' (see mockActive). */
	ALLOW_MOCK?: string;
}

export class DiscogsError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = 'DiscogsError';
		this.status = status;
	}
}

export interface Rate {
	limit: number;
	used: number;
	remaining: number;
}

export interface DiscogsClient {
	get<T>(path: string, query?: Record<string, string | number>): Promise<{ data: T; rate: Rate }>;
}

export interface TokenPair {
	key: string;
	secret: string;
}

interface Transport {
	fetch?: typeof fetch;
	/** Waits between 429 retries; injectable so tests do not wait. */
	sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const realFetch: typeof fetch = (input, init) => fetch(input, init);

const num = (v: string | null) => {
	const n = Number(v);
	return v !== null && Number.isFinite(n) ? n : 0;
};

function readRate(h: Headers): Rate {
	return {
		limit: num(h.get('x-discogs-ratelimit')),
		used: num(h.get('x-discogs-ratelimit-used')),
		remaining: num(h.get('x-discogs-ratelimit-remaining'))
	};
}

function oauthHeader(
	consumerKey: string,
	consumerSecret: string,
	token: TokenPair | undefined,
	extra: Record<string, string> = {}
): string {
	const enc = encodeURIComponent;
	const params: Record<string, string> = {
		oauth_consumer_key: consumerKey,
		oauth_nonce: crypto.randomUUID().replaceAll('-', ''),
		oauth_signature_method: 'PLAINTEXT',
		oauth_timestamp: String(Math.floor(Date.now() / 1000)),
		oauth_version: '1.0',
		...(token ? { oauth_token: token.key } : {}),
		...extra
	};
	const signature = `${enc(consumerSecret)}&${token ? enc(token.secret) : ''}`;
	const parts = Object.entries(params).map(([k, v]) => `${k}="${enc(v)}"`);
	parts.push(`oauth_signature="${signature}"`);
	return `OAuth ${parts.join(', ')}`;
}

/** One HTTP GET with the 429 retry policy. Errors carry the status and path only, never headers or query. */
async function send(
	path: string,
	query: Record<string, string | number> | undefined,
	authorization: () => string,
	t: Transport
): Promise<Response> {
	const f = t.fetch ?? realFetch;
	const sleep = t.sleep ?? realSleep;
	const qs = query && Object.keys(query).length ? `?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}` : '';
	for (let attempt = 0; ; attempt++) {
		const res = await f(`${BASE}${path}${qs}`, {
			method: 'GET',
			headers: { Authorization: authorization(), 'User-Agent': USER_AGENT, Accept: 'application/json' }
		});
		if (res.status === 429 && attempt < MAX_RETRIES) {
			await res.body?.cancel().catch(() => {});
			await sleep(RETRY_WAIT_MS);
			continue;
		}
		if (res.status >= 400) {
			await res.body?.cancel().catch(() => {});
			throw new DiscogsError(res.status, `Discogs ${res.status} on ${path}`);
		}
		return res;
	}
}

export function createDiscogsClient(
	o: { consumerKey: string; consumerSecret: string; token?: TokenPair } & Transport
): DiscogsClient {
	const authorization = o.token
		? () => oauthHeader(o.consumerKey, o.consumerSecret, o.token)
		: () => `Discogs key=${o.consumerKey}, secret=${o.consumerSecret}`;
	return {
		async get<T>(path: string, query?: Record<string, string | number>) {
			const res = await send(path, query, authorization, o);
			return { data: (await res.json()) as T, rate: readRate(res.headers) };
		}
	};
}

export interface ClientOptions extends Transport {
	/** Mock mode only: make every call fail with this status. */
	mockStatus?: number;
	/** Mock mode only: make one page of the collection or wantlist fail. */
	mockFail?: MockFail;
}

export async function clientFor(
	env: DiscogsEnv,
	user?: { tokenEnc: string },
	opts: ClientOptions = {}
): Promise<DiscogsClient> {
	const mock = mockActive(env);
	const token = user ? (JSON.parse(await decrypt(user.tokenEnc, env.TOKEN_ENC_KEY, 'user-token')) as TokenPair) : undefined;
	return createDiscogsClient({
		consumerKey: env.DISCOGS_CONSUMER_KEY,
		consumerSecret: env.DISCOGS_CONSUMER_SECRET,
		token,
		fetch: mock ? createMockFetch(opts.mockStatus, opts.mockFail) : opts.fetch,
		sleep: opts.sleep
	});
}

function parseTokenResponse(text: string): TokenPair {
	const p = new URLSearchParams(text);
	const key = p.get('oauth_token');
	const secret = p.get('oauth_token_secret');
	if (!key || !secret) throw new DiscogsError(502, 'Discogs returned no token');
	return { key, secret };
}

function transportFor(env: DiscogsEnv, opts: Transport): Transport {
	return mockActive(env) ? { ...opts, fetch: createMockFetch() } : opts;
}

export async function requestToken(
	env: DiscogsEnv,
	callbackUrl: string,
	opts: Transport = {}
): Promise<{ key: string; secret: string; authorizeUrl: string }> {
	const auth = () =>
		oauthHeader(env.DISCOGS_CONSUMER_KEY, env.DISCOGS_CONSUMER_SECRET, undefined, {
			oauth_callback: callbackUrl
		});
	const res = await send('/oauth/request_token', undefined, auth, transportFor(env, opts));
	const token = parseTokenResponse(await res.text());
	if (mockActive(env)) {
		// Skip Discogs: bounce straight back to our own callback with a fake verifier.
		const back = new URL(callbackUrl);
		back.searchParams.set('oauth_token', token.key);
		back.searchParams.set('oauth_verifier', MOCK_VERIFIER);
		return { ...token, authorizeUrl: back.toString() };
	}
	return { ...token, authorizeUrl: `${AUTHORIZE_URL}?oauth_token=${encodeURIComponent(token.key)}` };
}

export async function accessToken(
	env: DiscogsEnv,
	request: TokenPair,
	verifier: string,
	opts: Transport = {}
): Promise<TokenPair> {
	const auth = () =>
		oauthHeader(env.DISCOGS_CONSUMER_KEY, env.DISCOGS_CONSUMER_SECRET, request, {
			oauth_verifier: verifier
		});
	const res = await send('/oauth/access_token', undefined, auth, transportFor(env, opts));
	return parseTokenResponse(await res.text());
}
