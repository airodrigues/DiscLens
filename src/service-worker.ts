/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// DiscLens service worker. Scope is /disclens/ (the script lives at /disclens/service-worker.js); the same
// domain hosts an unrelated site at /, which this worker never sees.
//
// Caches:
//   disclens-shell-<version>  immutable build assets + static files, filled on install, cache-first.
//   disclens-pages-<version>  HTML of the Garimpo page ONLY (/dig, /en/dig), network-first. Wiped on logout and
//                             whenever an app screen answers with a redirect (the session is gone).
// Only navigations to the six app screens are intercepted; landing, login and every other path go straight to the
// network. Never cached or intercepted: /api/*, /auth/*, non-GET requests, cross-origin requests, redirects and
// anything that is not a plain 200 (so a logged-out bounce to the landing page is never stored).
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';

const sw = self as unknown as ServiceWorkerGlobalScope;

const SCOPE = new URL(sw.registration.scope).pathname; // '/disclens/'
const BASE = SCOPE.replace(/\/$/, ''); // '/disclens'
const PREFIX = 'disclens-';
const SHELL = `${PREFIX}shell-${version}`;
const PAGES = `${PREFIX}pages-${version}`;
const NAV_TIMEOUT_MS = 3000;

const PRECACHE = [...immutable, ...assets].map((a) => `${BASE}/${a.path.replace(/^\//, '')}`);
const PRECACHED = new Set(PRECACHE);

// Screens behind the login: '/disclens/dig', '/disclens/en/settings', ...
const APP_SCREEN = new RegExp(`^${BASE}(/en)?/(dashboard|collection|wantlist|deals|dig|settings)/?$`);
// The only page ever stored: it works offline; the others hold account data and are useless offline.
const DIG = new RegExp(`^${BASE}(/en)?/dig/?$`);

const isAppScreen = (url: URL) => APP_SCREEN.test(url.pathname);
const isDig = (url: URL) => DIG.test(url.pathname);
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

/** The session is gone when an app screen answers with a redirect somewhere else (the landing page). */
const sessionGone = (res: Response, url: URL) =>
	res.type === 'opaqueredirect' || (res.redirected && new URL(res.url).pathname !== url.pathname);

async function clearPages(): Promise<void> {
	for (const name of await caches.keys()) if (name.startsWith(`${PREFIX}pages-`)) await caches.delete(name);
}

/** Stores the Garimpo page; any other URL is ignored. */
async function storePage(url: URL, res: Response): Promise<void> {
	if (!isDig(url) || !cacheable(res, url)) return;
	await (await caches.open(PAGES)).put(digKeyFor(url), res);
}

/** Looks at an app-screen answer: a vanished session wipes the page caches, a good Garimpo page is stored. */
async function settle(url: URL, res: Response): Promise<void> {
	if (sessionGone(res, url)) await clearPages();
	else await storePage(url, res);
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
	const cached = isDig(url) ? await (await caches.open(PAGES)).match(digKeyFor(url)) : undefined;

	// Kept alive for the whole event so a late answer can still be settled (stored, or the caches wiped).
	const network = fetch(request).then(async (res) => {
		await settle(url, res.clone()).catch(() => {});
		return res;
	});
	event.waitUntil(network.catch(() => {}));
	try {
		if (!cached) return await network;
		// Garimpo only: a slow server must not keep the user waiting when a copy exists.
		let timer: ReturnType<typeof setTimeout> | undefined;
		const slow = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS);
		});
		try {
			return await Promise.race([network, slow]);
		} finally {
			clearTimeout(timer);
		}
	} catch {
		if (cached) return cached;
		// No network: an app screen ends on the cached Garimpo page of the same locale (address bar and content
		// agree); without a copy the browser shows its own offline error.
		const dig = await (await caches.open(PAGES)).match(digKeyFor(url));
		return dig ? Response.redirect(digKeyFor(url), 302) : Response.error();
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
					try {
						await settle(url, await fetch(url.href, { credentials: 'same-origin' }));
					} catch {
						// offline: nothing to refresh
					}
				})
			)
		);
	}
});
