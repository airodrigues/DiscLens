// The client side of the sync (the browser calls Discogs itself), shared by the Settings page (manual and post-login runs) and the app layout
// (automatic run when the data is older than six hours). The loop itself lives in sync-core.ts.
import { invalidate, invalidateAll } from '$app/navigation';
import { resolve } from '$app/paths';
import { fetchDiscogs, waitForRoom } from '#lib/discogs-fetch.js';
import { href } from '#lib/i18n.js';
import { refreshLibrary } from '#lib/offline/client.js';
import { createSyncRunner, newSyncState } from '#lib/sync-core.js';

export type { SyncProgress, SyncStatus } from '#lib/sync-core.js';

/** Reactive state of the running (or last) sync: idle | running | done | error, progress, error code. */
export const syncState = $state(newSyncState());

/** Identifies this tab in the cross-tab lock; the background worker shares it, so the lock is this tab's for both. */
export const tabId = Math.random().toString(36).slice(2);

const runner = createSyncRunner(syncState, {
	ownerId: tabId,
	next: (signal) => fetch(resolve('/api/sync/next'), { method: 'POST', signal }),
	// A bare GET (no custom headers, so no preflight). A 401 (revoked token) arrives without CORS headers: fetchDiscogs tells it from a network failure or a 429 (status 0).
	// Waits for room under 55 calls a minute in this tab first (the worker may have just spent its share).
	fetchDiscogs: async (url, signal) => {
		await waitForRoom(55, { signal });
		return fetchDiscogs(url, { signal });
	},
	post: (step, responses, signal) =>
		fetch(resolve('/api/sync/step'), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ...step, responses }),
			signal
		}),
	onUnauthorized: () => window.location.assign(`${href('/')}?auth=expired`),
	// The server flagged the account: reload the shell data so the reconnect line shows up.
	onReconnect: () => void invalidate('app:shell').catch(() => {}),
	onDone: async () => {
		// The sync is complete; failing to refresh the page data must not look like a sync error.
		await invalidateAll().catch(() => {});
		// Garimpo's offline copy follows every completed sync.
		await refreshLibrary();
	},
	get storage() {
		try {
			return localStorage;
		} catch {
			return undefined;
		}
	}
});

export const startSync = runner.start;
export const stopSync = runner.stop;
