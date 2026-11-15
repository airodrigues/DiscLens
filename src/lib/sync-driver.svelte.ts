// The client side of the sync, shared by the Settings page (manual and post-login runs) and the app layout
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
	step: (signal) => fetch(resolve('/api/sync/step'), { method: 'POST', signal }),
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
