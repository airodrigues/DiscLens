// The client side of the sync (the browser calls Discogs itself), shared by the Settings page (manual and post-login runs) and the app layout
// (automatic run when the data is older than six hours). The loop itself lives in sync-core.ts.
import { invalidateAll } from '$app/navigation';
import { resolve } from '$app/paths';
import { href } from '#lib/i18n.js';
import { refreshLibrary } from '#lib/offline/client.js';
import { createSyncRunner, newSyncState } from '#lib/sync-core.js';

export type { SyncProgress, SyncStatus } from '#lib/sync-core.js';

/** Reactive state of the running (or last) sync: idle | running | done | error, progress, error code. */
export const syncState = $state(newSyncState());

const runner = createSyncRunner(syncState, {
	next: (signal) => fetch(resolve('/api/sync/next'), { method: 'POST', signal }),
	// A bare GET (no custom headers, so no preflight). Anything but an answer from Discogs counts as a network error.
	fetchDiscogs: async (url, signal) => {
		try {
			const res = await fetch(url, { signal });
			return { status: res.status, body: await res.json().catch(() => null) };
		} catch {
			return { status: 0, body: null };
		}
	},
	post: (step, responses, signal) =>
		fetch(resolve('/api/sync/step'), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ...step, responses }),
			signal
		}),
	onUnauthorized: () => window.location.assign(`${href('/')}?auth=expired`),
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
