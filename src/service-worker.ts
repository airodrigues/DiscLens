/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// DiscLens service worker. Scope is /disclens/ (the script lives at /disclens/service-worker.js); the same
// domain hosts an unrelated site at /, which this worker never sees.
//
// Caches:
//   disclens-shell-<version>  immutable build assets + static files, filled on install, cache-first.
//   disclens-pages-<version>  HTML of app screens (the user's data!), network-first, cleared on logout.
// Never cached or intercepted: /api/*, /auth/*, non-GET requests, cross-origin requests, redirects and
// anything that is not a plain 200 (so a logged-out visit that bounces to the landing page is never stored).
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';

const sw = self as unknown as ServiceWorkerGlobalScope;

const SCOPE = new URL(sw.registration.scope).pathname; // '/disclens/'
const BASE = SCOPE.replace(/\/$/, ''); // '/disclens'
const PREFIX = 'disclens-';
const SHELL = `${PREFIX}shell-${version}`;
const PAGES = `${PREFIX}pages-${version}`;
const NAV_TIMEOUT_MS = 3000;
const MAX_PAGES = 40;

const PRECACHE = [...immutable, ...assets].map((a) => `${BASE}/${a.path.replace(/^\//, '')}`);
const PRECACHED = new Set(PRECACHE);

// Screens behind the login: '/disclens/dig', '/disclens/en/settings', ...
const APP_SCREEN = new RegExp(`^${BASE}(/en)?/(dashboard|collection|wantlist|deals|dig|settings)/?$`);

const isAppScreen = (url: URL) => APP_SCREEN.test(url.pathname);
const pageKey = (url: URL) => `${url.origin}${url.pathname}${url.search}`;
/** The offline fallback: the Garimpo screen in the language of the requested path. */
const fallbackKey = (url: URL) => {
	const english = url.pathname === `${BASE}/en` || url.pathname.startsWith(`${BASE}/en/`);
	return `${url.origin}${BASE}${english ? '/en' : ''}/dig`;
};

/** Only a plain, final, successful HTML answer for exactly this URL may be stored. */
function cacheable(res: Response, url: URL): boolean {
	if (res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
	if (!(res.headers.get('content-type') ?? '').includes('text/html')) return false;
	return res.url === '' || new URL(res.url).pathname === url.pathname;
}

async function storePage(url: URL, res: Response): Promise<void> {
	if (!isAppScreen(url) || !cacheable(res, url)) return;
	const cache = await caches.open(PAGES);
	await cache.put(pageKey(url), res);
	const keys = await cache.keys();
	for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_PAGES))) await cache.delete(stale);
}

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(SHELL);
			await cache.addAll(PRECACHE);
			await sw.skipWaiting();
		})()
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) {
				if (name.startsWith(PREFIX) && name !== SHELL && name !== PAGES) await caches.delete(name);
			}
			await sw.clients.claim();
		})()
	);
});

async function navigate(event: FetchEvent, url: URL): Promise<Response> {
	const request = event.request;
	const cache = await caches.open(PAGES);
	const cached = isAppScreen(url) ? await cache.match(pageKey(url)) : undefined;

	const network = fetch(request).then((res) => {
		// Store a copy for next time, even if the timeout below already served the cached one.
		event.waitUntil(storePage(url, res.clone()).catch(() => {}));
		return res;
	});
	try {
		if (!cached) return await network;
		network.catch(() => {}); // the race below may be settled by the timeout; this one must not go unhandled
		return await Promise.race([
			network,
			new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS))
		]);
	} catch {
		if (cached) return cached;
		const fallback = await cache.match(fallbackKey(url));
		return fallback ?? Response.error();
	}
}

async function precached(request: Request): Promise<Response> {
	const cache = await caches.open(SHELL);
	return (await cache.match(request)) ?? fetch(request);
}

sw.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== sw.location.origin) return;
	if (url.pathname !== BASE && !url.pathname.startsWith(SCOPE)) return;
	const rest = url.pathname.slice(BASE.length);
	if (rest === '/api' || rest.startsWith('/api/') || rest === '/auth' || rest.startsWith('/auth/')) return;

	if (request.mode === 'navigate') event.respondWith(navigate(event, url));
	else if (PRECACHED.has(url.pathname) && !url.search) event.respondWith(precached(request));
});

type ClientMessage = { type: 'clear-pages' } | { type: 'cache-pages'; urls: string[] };

sw.addEventListener('message', (event) => {
	const message = event.data as ClientMessage | undefined;
	if (message?.type === 'clear-pages') {
		event.waitUntil(
			(async () => {
				for (const name of await caches.keys()) if (name.startsWith(`${PREFIX}pages-`)) await caches.delete(name);
			})()
		);
	} else if (message?.type === 'cache-pages' && Array.isArray(message.urls)) {
		// The client asks for the Garimpo screen to be stored while online, so it works offline from the first visit.
		event.waitUntil(
			Promise.all(
				message.urls.map(async (raw) => {
					const url = new URL(String(raw), sw.location.origin);
					if (url.origin !== sw.location.origin || !isAppScreen(url)) return;
					try {
						await storePage(url, await fetch(url.href, { credentials: 'same-origin' }));
					} catch {
						// offline: nothing to refresh
					}
				})
			)
		);
	}
});
