// The client side of the background work: while the app is open and visible in ONE tab, fetches the pressing country
// and the price of releases from Discogs with this browser's own address (at most 20 calls a minute) and posts them to
// the server. The loop itself lives in work-core.ts. It never runs during a sync, and holds its own cross-tab lock (dl_work_lock) and yields to a sync running in any tab.
import { invalidate, invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import { resolve } from '$app/paths';
import { basePath, href } from '#lib/i18n.js';
import { fetchDiscogs } from '#lib/discogs-fetch.js';
import { isReconnectAnswer } from '#lib/reconnect.js';
import { LOCK_KEY, LOCK_STALE_MS, syncLockReleased } from '#lib/sync-core.js';
import { syncState, tabId } from '#lib/sync-driver.svelte.js';
import { createWorker, type WorkerResult, type WorkerTask } from '#lib/work-core.js';
import { publishCountries, workEvents } from '#lib/work-events.svelte.js';
import { deLocalizeHref } from '#lib/paraglide/runtime.js';

/** The page data (prices, countries) changes under these screens; elsewhere nothing needs reloading. */
const LIVE_SCREENS = new Set(['dashboard', 'wantlist', 'deals', 'collection']);
const RELOAD_MS = 5 * 60_000;
const WORK_LOCK_KEY = 'dl_work_lock';
const HEARTBEAT_MS = 30_000;

function storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined {
	try {
		return localStorage;
	} catch {
		return undefined;
	}
}

function readLock(key = WORK_LOCK_KEY): { owner: string; at: number } | null {
	try {
		const raw = storage()?.getItem(key) ?? null;
		if (raw === null) return null;
		const i = raw.lastIndexOf('|');
		return i < 0 ? { owner: '', at: Number(raw) } : { owner: raw.slice(0, i), at: Number(raw.slice(i + 1)) };
	} catch {
		return null;
	}
}

/** Takes (or refreshes) the cross-tab lock; false while another tab holds a fresh one. */
function acquire(): boolean {
	const lock = readLock();
	if (lock && lock.owner !== tabId && Date.now() - lock.at < LOCK_STALE_MS) return false;
	try {
		storage()?.setItem(WORK_LOCK_KEY, `${tabId}|${Date.now()}`);
	} catch {
		/* storage unavailable: no cross-tab protection, the server still validates everything */
	}
	return true;
}
function release() {
	try {
		if (readLock()?.owner === tabId) storage()?.removeItem(WORK_LOCK_KEY);
	} catch {
		/* ignore */
	}
}

/** A sync in ANY tab (fresh dl_sync_lock) keeps the worker out of its way. */
function syncRunningElsewhere(): boolean {
	const lock = readLock(LOCK_KEY);
	return lock !== null && Date.now() - lock.at < LOCK_STALE_MS;
}

const canRun = () => {
	if (document.visibilityState !== 'visible' || !navigator.onLine || syncState.status === 'running' || syncRunningElsewhere()) {
		release();
		return false;
	}
	return acquire();
};

// Reloads the open screen's data at most every five minutes (a trailing reload catches what arrived in between).
let lastReload = 0;
let reloadTimer: ReturnType<typeof setTimeout> | undefined;
function reloadSoon() {
	const screen = deLocalizeHref(page.url.pathname).slice(basePath().length).split('/').filter(Boolean)[0] ?? '';
	// The dashboard fills its pressing map live from what the worker publishes (and reloads once at the end): no timed reload then.
	if (!LIVE_SCREENS.has(screen) || reloadTimer || (screen === 'dashboard' && workEvents.liveMap)) return;
	const wait = Math.max(0, lastReload + RELOAD_MS - Date.now());
	reloadTimer = setTimeout(() => {
		reloadTimer = undefined;
		lastReload = Date.now();
		void invalidateAll().catch(() => {});
	}, wait);
}

const worker = createWorker({
	next: async () => {
		const res = await fetch(resolve('/api/work/next'), { method: 'POST' });
		if (res.status === 401) {
			window.location.assign(`${href('/')}?auth=expired`);
			return { tasks: [] };
		}
		if (!res.ok) throw new Error(String(res.status));
		return (await res.json()) as { tasks: WorkerTask[]; nextAt?: string };
	},
	fetchDiscogs: (url) => fetchDiscogs(url),
	done: async (results: WorkerResult[]) => {
		try {
			const res = await fetch(resolve('/api/work/done'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ results })
			});
			return res.status === 401 ? 'unauthorized' : res.status === 403 && (await isReconnectAnswer(res)) ? 'reconnect' : res.ok ? 'ok' : 'error';
		} catch {
			return 'error';
		}
	},
	canRun,
	onEnriched: publishCountries,
	onApplied: reloadSoon,
	onUnauthorized: () => window.location.assign(`${href('/')}?auth=expired`),
	// The server flagged the account: reload the shell data so the reconnect line shows up.
	onReconnect: () => void invalidate('app:shell').catch(() => {})
});

/** Starts the worker for this tab; returns the cleanup (the layout calls it for a signed-in user). */
export function startWork(): () => void {
	const wake = () => worker.wake();
	// Keeps the lock fresh (it goes stale after two minutes) and lets it go when the tab is hidden.
	const heartbeat = setInterval(canRun, HEARTBEAT_MS);
	document.addEventListener('visibilitychange', wake);
	window.addEventListener('online', wake);
	// A sync that ended in another tab or window (the worker may be sleeping up to an hour) brought new releases: look again.
	const onStorage = (e: StorageEvent) => {
		if (syncLockReleased(e)) worker.wake();
	};
	window.addEventListener('storage', onStorage);
	// A finished sync may have brought new releases while the worker was idling: look again at once.
	const stopWatching = $effect.root(() => {
		$effect(() => {
			if (syncState.status === 'done') worker.wake();
		});
	});
	void worker.start();
	return () => {
		stopWatching();
		clearInterval(heartbeat);
		document.removeEventListener('visibilitychange', wake);
		window.removeEventListener('online', wake);
		window.removeEventListener('storage', onStorage);
		worker.stop();
		clearTimeout(reloadTimer);
		reloadTimer = undefined;
		release();
	};
}
