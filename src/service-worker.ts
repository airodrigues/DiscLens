/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// DiscLens service worker. Scope is /disclens/ (the script lives at /disclens/service-worker.js); the same
// domain hosts an unrelated site at /, which this worker never sees.
//
// Caches:
//   disclens-shell-<version>  immutable build assets + static files, filled on install, cache-first.
//   disclens-pages-<version>  HTML of the Garimpo page ONLY (/dig, /en/dig). The network always goes first and the
//                             stored copy is served only when the request fails (no timeout race). Each copy carries
//                             the time it was stored and is refused (and deleted) after 30 days. Wiped on logout and
//                             whenever an app screen ends up somewhere that is not an app screen (session gone).
// Only navigations to the six app screens are intercepted; landing, login and every other path go straight to the
// network. Never cached or intercepted: /api/*, /auth/*, non-GET requests, cross-origin requests, redirects and
// anything that is not a plain 200 (so a logged-out bounce to the landing page is never stored).
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { isExpired } from './lib/offline/age';
import { createWipeGuard } from './lib/offline/guard';
import { isAppScreenPath, isDigPath, redirectEndsSession } from './lib/offline/paths';

const sw = self as unknown as ServiceWorkerGlobalScope;

const SCOPE = new URL(sw.registration.scope).pathname; // '/disclens/'
const BASE = SCOPE.replace(/\/$/, ''); // '/disclens'
const PREFIX = 'disclens-';
const SHELL = `${PREFIX}shell-${version}`;
const PAGES = `${PREFIX}pages-${version}`;
const STORED_AT = 'x-disclens-stored-at';
// Bumped by every wipe; a store that began before a wipe must not put data back.
const wipes = createWipeGuard();

const PRECACHE = [...immutable, ...assets].map((a) => `${BASE}/${a.path.replace(/^\//, '')}`);
const PRECACHED = new Set(PRECACHE);

const isAppScreen = (url: URL) => isAppScreenPath(url.pathname, BASE);
const isDig = (url: URL) => isDigPath(url.pathname, BASE);
/** Cache key of the Garimpo page in the language of the given path. */
const digKeyFor = (url: URL) => {
	const english = url.pathname === `${BASE}/en` || url.pathname.startsWith(`${BASE}/en/`);
	return `${url.origin}${BASE}${english ? '/en' : ''}/dig`;
};

/** Only a plain, final, successful HTML answer for exactly this URL may be stored. */
function cacheable(res: Response, url: URL): boolean {
	if (res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
	if (!(res.headers.get('content-type') ?? '').includes('text/html')) return false;
	return res.url === '' || new URL(res.url).pathname === url.pathname;
}

async function clearPages(): Promise<void> {
	wipes.wipe();
	for (const name of await caches.keys()) if (name.startsWith(`${PREFIX}pages-`)) await caches.delete(name);
}

/** A copy of the response labelled with the time it was stored. */
function stamped(res: Response): Response {
	const headers = new Headers(res.headers);
	headers.set(STORED_AT, String(Date.now()));
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The stored Garimpo page for this URL's language; a copy older than 30 days (or unlabelled) is deleted and absent. */
async function storedDig(url: URL): Promise<Response | undefined> {
	const cache = await caches.open(PAGES);
	const key = digKeyFor(url);
	const hit = await cache.match(key);
	if (!hit) return undefined;
	if (isExpired(hit.headers.get(STORED_AT))) {
		await cache.delete(key);
		return undefined;
	}
	return hit;
}

/** Stores the Garimpo page; any other URL is ignored. `token` says which wipe generation the request began in. */
async function storePage(url: URL, res: Response, token: number): Promise<void> {
	if (!isDig(url) || !cacheable(res, url)) return;
	const copy = stamped(res);
	const cache = await caches.open(PAGES);
	// Re-checked immediately before the write, and again right after it: a wipe in between removes what was written.
	if (!wipes.valid(token)) return;
	await cache.put(digKeyFor(url), copy);
	if (!wipes.valid(token)) await cache.delete(digKeyFor(url));
}

/**
 * Looks at an app-screen answer. A navigation's redirect is opaque (the target is hidden), so it is followed once
 * here to see where it ends: an app screen (trailing slash) is fine, anything else means the session is gone.
 */
async function settle(url: URL, res: Response, token: number): Promise<void> {
	if (res.type === 'opaqueredirect') {
		const probe = await fetch(url.href, { credentials: 'same-origin' });
		void probe.body?.cancel().catch(() => {});
		if (redirectEndsSession(new URL(probe.url).pathname, BASE)) await clearPages();
	} else if (res.redirected) {
		if (redirectEndsSession(new URL(res.url).pathname, BASE)) await clearPages();
	} else {
		await storePage(url, res, token);
	}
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
	const token = wipes.token();
	// Kept alive for the whole event so a late answer can still be settled (stored, or the caches wiped).
	const network = fetch(event.request).then(async (res) => {
		await settle(url, res.clone(), token).catch(() => {});
		return res;
	});
	event.waitUntil(network.catch(() => {}));
	try {
		// The network answer is always what the user gets, however slow. A stored copy is for a failed request only.
		return await network;
	} catch {
		// No network: an app screen ends on the cached Garimpo page of the same locale (address bar and content
		// agree); without a fresh copy the browser shows its own offline error.
		const copy = await storedDig(url);
		if (!copy) return Response.error();
		return isDig(url) ? copy : Response.redirect(digKeyFor(url), 302);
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

	if (request.mode === 'navigate') {
		if (isAppScreen(url)) event.respondWith(navigate(event, url));
	} else if (PRECACHED.has(url.pathname) && !url.search) event.respondWith(precached(request));
});

type ClientMessage = { type: 'clear-pages' } | { type: 'cache-pages'; urls: string[] };

sw.addEventListener('message', (event) => {
	const message = event.data as ClientMessage | undefined;
	if (message?.type === 'clear-pages') {
		event.waitUntil(clearPages());
	} else if (message?.type === 'cache-pages' && Array.isArray(message.urls)) {
		// The client asks for the Garimpo screen to be stored while online, so it works offline from the first visit.
		event.waitUntil(
			Promise.all(
				message.urls.map(async (raw) => {
					const url = new URL(String(raw), sw.location.origin);
					if (url.origin !== sw.location.origin || !isDig(url)) return;
					const token = wipes.token();
					try {
						await settle(url, await fetch(url.href, { credentials: 'same-origin' }), token);
					} catch {
						// offline: nothing to refresh
					}
				})
			)
		);
	}
});
