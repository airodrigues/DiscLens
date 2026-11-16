// OAuth 1.0a HMAC-SHA1 URL signing (RFC 5849). The Worker only signs; the browser makes the Discogs calls.
import { mockActive } from './mock';
import { parseSearchParams } from './search';

export type DiscogsQuery = Record<string, string | number>;

export interface SignEnv {
	DISCOGS_CONSUMER_KEY: string;
	DISCOGS_CONSUMER_SECRET: string;
	DISCOGS_MOCK?: string;
	ALLOW_MOCK?: string;
}

const REAL_BASE = 'https://api.discogs.com';

/** RFC 3986 percent-encoding. */
const enc = (s: string) =>
	encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function discogsBase(env: SignEnv, origin: string): string {
	return mockActive(env) ? `${origin}/disclens/__mock/discogs` : REAL_BASE;
}

/** Signature base string: `GET&<enc url>&<enc sorted params>`. */
export function baseString(method: 'GET', url: string, params: Record<string, string>): string {
	const pairs = Object.entries(params)
		.map(([k, v]) => [enc(k), enc(v)] as const)
		.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
		.map(([k, v]) => `${k}=${v}`)
		.join('&');
	return `${method}&${enc(url)}&${enc(pairs)}`;
}

async function hmacSha1Base64(key: string, data: string): Promise<string> {
	const te = new TextEncoder();
	const k = await crypto.subtle.importKey('raw', te.encode(key), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
	const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(data)));
	let bin = '';
	for (const b of sig) bin += String.fromCharCode(b);
	return btoa(bin);
}

function randomNonce(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function signUrl(
	env: SignEnv,
	origin: string,
	path: string,
	query: DiscogsQuery,
	token?: { key: string; secret: string },
	extraOauth?: Record<string, string>,
	now: () => number = () => Date.now(),
	nonce: () => string = randomNonce
): Promise<string> {
	const params: Record<string, string> = {};
	for (const [k, v] of Object.entries(query)) {
		if (k.toLowerCase().startsWith('oauth_')) throw new Error('oauth_* keys are not allowed in the query');
		params[k] = String(v);
	}
	params.oauth_consumer_key = env.DISCOGS_CONSUMER_KEY;
	params.oauth_nonce = nonce();
	params.oauth_signature_method = 'HMAC-SHA1';
	params.oauth_timestamp = String(Math.floor(now() / 1000));
	params.oauth_version = '1.0';
	if (token) params.oauth_token = token.key;
	Object.assign(params, extraOauth);
	// The base string always names the real Discogs URL, so a mock URL carries the signature a real one would.
	const key = `${enc(env.DISCOGS_CONSUMER_SECRET)}&${token ? enc(token.secret) : ''}`;
	const signature = await hmacSha1Base64(key, baseString('GET', REAL_BASE + path, params));
	const qs = Object.entries({ ...params, oauth_signature: signature })
		.map(([k, v]) => `${enc(k)}=${enc(v)}`)
		.join('&');
	return `${discogsBase(env, origin)}${path}?${qs}`;
}

const intIn = (v: string | number, min: number, max: number) =>
	/^\d+$/.test(String(v)) && Number(v) >= min && Number(v) <= max;
const SEARCH_KEYS = new Set(['q', 'barcode', 'type', 'per_page']);
const TRACK_KEYS = ['track', 'type', 'sort', 'sort_order', 'per_page', 'page'];

/** The closed allowlist of signable requests (GET only). `me` null = not logged in. */
export function allowedRequest(
	path: string,
	query: DiscogsQuery,
	me: { username: string; currency: string } | null
): boolean {
	const keys = Object.keys(query);
	const none = keys.length === 0;
	// The two token-exchange paths are signable only by the auth routes (logged out); a logged-in account never signs them.
	if (path === '/oauth/request_token' || path === '/oauth/access_token') return !me && none;
	if (!me) return false;
	if (path === '/oauth/identity') return none;

	const listing =
		keys.every((k) => k === 'page' || k === 'per_page') &&
		(!('page' in query) || intIn(query.page, 1, 10000)) &&
		(!('per_page' in query) || intIn(query.per_page, 1, 100));

	const user = /^\/users\/([^/]+)(\/.*)?$/.exec(path);
	if (user) {
		let name: string;
		try {
			name = decodeURIComponent(user[1]);
		} catch {
			return false;
		}
		if (name !== me.username) return false;
		switch (user[2] ?? '') {
			case '':
			case '/collection/folders':
			case '/collection/value':
				return none;
			case '/collection/folders/0/releases':
			case '/wants':
				return listing;
			default:
				return false;
		}
	}
	if (/^\/releases\/[1-9]\d*$/.test(path)) return keys.every((k) => k === 'curr_abbr') && (none || query.curr_abbr === me.currency);
	if (/^\/masters\/[1-9]\d*\/versions$/.test(path)) return keys.every((k) => k === 'per_page') && (none || intIn(query.per_page, 1, 5));
	if (path === '/database/search') {
		if ('track' in query) {
			// Song search: exactly these keys, one fixed shape, and only `track` is free text (same length rule as `q`).
			if (keys.length !== TRACK_KEYS.length || !TRACK_KEYS.every((k) => k in query)) return false;
			const track = String(query.track).trim();
			return (
				track.length >= 2 &&
				track.length <= 100 &&
				query.type === 'release' &&
				query.sort === 'have' &&
				query.sort_order === 'desc' &&
				String(query.per_page) === '50' &&
				intIn(query.page, 1, 20)
			);
		}
		if (!keys.every((k) => SEARCH_KEYS.has(k))) return false;
		if ('type' in query && query.type !== 'release') return false;
		if ('per_page' in query && String(query.per_page) !== '20') return false;
		if ('q' in query && 'barcode' in query) return false;
		const sp = new URLSearchParams();
		if ('q' in query) sp.set('q', String(query.q));
		if ('barcode' in query) sp.set('barcode', String(query.barcode));
		return ('q' in query || 'barcode' in query) && parseSearchParams(sp) !== null;
	}
	return false;
}
