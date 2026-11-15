// Browser glue for the offline features: service worker registration, refreshing the local library copy and
// wiping everything on logout. Every function degrades silently; none of them may break the app.
import { dev } from '$app/env';
import { resolve } from '$app/paths';
import { basePath, href } from '#lib/i18n.js';
import type { LibraryEntry } from '#lib/match.js';
import { clearLibrary, libraryMeta, saveLibrary } from './library';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CLEAR_TIMEOUT_MS = 1500;

/** Registers /disclens/service-worker.js with scope /disclens/. Production builds only. */
export function registerServiceWorker(): void {
	if (dev || !('serviceWorker' in navigator)) return;
	navigator.serviceWorker
		.register(`${basePath()}/service-worker.js`, { scope: `${basePath()}/`, type: 'module' })
		.catch(() => {});
}

async function postToWorker(message: unknown): Promise<void> {
	if (!('serviceWorker' in navigator)) return;
	const registration = await navigator.serviceWorker.getRegistration(`${basePath()}/`);
	registration?.active?.postMessage(message);
}

/** Asks the worker to store the Garimpo screen now, so it opens offline even before the first navigation to it. */
export async function cacheDigPage(): Promise<void> {
	if (dev || !('serviceWorker' in navigator)) return;
	try {
		const registration = await navigator.serviceWorker.ready;
		registration.active?.postMessage({ type: 'cache-pages', urls: [href('/dig')] });
	} catch {
		// no worker
	}
}

/** Downloads /api/library and replaces the local copy. Silent on any failure. */
export async function refreshLibrary(userId: number): Promise<void> {
	try {
		const res = await fetch(resolve('/api/library'));
		if (!res.ok) return;
		await saveLibrary((await res.json()) as LibraryEntry[], userId);
	} catch {
		// offline or server trouble: keep whatever copy there is
	}
}

/** Refreshes the copy when it is missing, older than 24 hours or belongs to another account. */
export async function refreshLibraryIfStale(userId: number): Promise<void> {
	const meta = await libraryMeta();
	if (meta && meta.userId === userId && Date.now() - meta.savedAt < MAX_AGE_MS) return;
	await refreshLibrary(userId);
}

/** Logout / account deletion: drops the local library and every cached page. Bounded, never throws. */
export async function clearOfflineData(): Promise<void> {
	const wipe = (async () => {
		try {
			await postToWorker({ type: 'clear-pages' });
			// Also done here: the Cache API is available to pages, so this does not depend on the worker being awake.
			for (const name of await caches.keys()) if (name.startsWith('disclens-pages-')) await caches.delete(name);
		} catch {
			// no Cache API
		}
		await clearLibrary();
	})();
	await Promise.race([wipe, new Promise((r) => setTimeout(r, CLEAR_TIMEOUT_MS))]);
}
