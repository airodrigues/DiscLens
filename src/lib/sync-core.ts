// The sync loop behind the client driver (src/lib/sync-driver.svelte.ts), free of SvelteKit and rune imports so it
// can be unit tested: the reactive state object and everything environmental are passed in.

import { isReconnectAnswer } from './reconnect';

export interface SyncProgress {
	phase: 'folders' | 'collection' | 'wants' | 'value' | 'done';
	page: number;
	pages: number | null;
	error: string | null;
}

export interface SyncStep {
	phase: SyncProgress['phase'];
	page: number;
	/** The claim token /api/sync/next handed out; the step post echoes it. */
	token: string;
}
export interface DiscogsAnswer {
	status: number;
	body: unknown;
}

export type SyncStatus = 'idle' | 'running' | 'done' | 'error';

export interface SyncState {
	status: SyncStatus;
	/** True while the running sync was started by the layout, not by a click. */
	auto: boolean;
	progress: SyncProgress | null;
	errorCode: string | null;
	noToken: boolean;
	/** Overall bar, 0 to 100. */
	barMax: number;
}

export const newSyncState = (): SyncState => ({ status: 'idle', auto: false, progress: null, errorCode: null, noToken: false, barMax: 0 });

export interface SyncDeps {
	/** Claims the next step: 200 `{phase, page, urls}`, 409 busy / no_token, 401 session gone. */
	next(signal: AbortSignal): Promise<Response>;
	/** One signed GET to Discogs, from this browser. A network failure (or a Discogs 429, which arrives without CORS headers) is `{status: 0}`. */
	fetchDiscogs(url: string, signal: AbortSignal): Promise<DiscogsAnswer>;
	/** Posts the step's answers; the server validates and stores them and answers with the progress. */
	post(step: SyncStep, responses: DiscogsAnswer[], signal: AbortSignal): Promise<Response>;
	/** Called on a 401 (session gone). */
	onUnauthorized(): void;
	/** Called on a 403 `reconnect_needed`: Discogs refused the token; the session stays and the app asks the person to reconnect. */
	onReconnect?(): void;
	/** Called after a completed sync: refresh page data and the offline copy. */
	onDone(): Promise<void>;
	/** Identifies this tab in the cross-tab lock; defaults to a random id. */
	ownerId?: string;
	storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
}

const BUSY_WAIT_MS = 1000;
// A step claimed by a page that was closed keeps its lock for 15 s (LOCK_TTL_MS): wait it out (with margin).
const BUSY_TRIES = 25;
export const LOCK_KEY = 'dl_sync_lock';
export const LOCK_STALE_MS = 120_000;
/** True for a `storage` event (from ANOTHER tab) that says a sync there let go of its lock: the sync ended or was cleared. */
export const syncLockReleased = (e: { key: string | null; newValue: string | null }): boolean => (e.key === LOCK_KEY || e.key === null) && e.newValue === null;
const LOCK_WAIT_MS = 2000;

export function createSyncRunner(state: SyncState, deps: SyncDeps) {
	const now = deps.now ?? Date.now;
	const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
	let current: Promise<void> | null = null;
	let abort: AbortController | undefined;
	let collectionPages: number | null = null;
	let wantsPages: number | null = null;

	const owner = deps.ownerId ?? Math.random().toString(36).slice(2);
	// The lock is "<owner>|<timestamp>". A bare number (older format) counts as another tab's lock.
	function readLock(): { owner: string | null; at: number } | null {
		try {
			const raw = deps.storage?.getItem(LOCK_KEY) ?? null;
			if (raw === null) return null;
			const i = raw.lastIndexOf('|');
			return i < 0 ? { owner: null, at: Number(raw) } : { owner: raw.slice(0, i), at: Number(raw.slice(i + 1)) };
		} catch {
			return null;
		}
	}
	// Another tab holds the cross-tab lock when its timestamp is younger than two minutes.
	function lockedElsewhere(): boolean {
		const lock = readLock();
		return lock !== null && lock.owner !== owner && now() - lock.at < LOCK_STALE_MS;
	}
	function touchLock() {
		// A fresh lock of another tab stays theirs (a manual run may go ahead anyway; the server step lock serializes).
		if (lockedElsewhere()) return;
		try {
			deps.storage?.setItem(LOCK_KEY, `${owner}|${now()}`);
		} catch {
			/* storage unavailable: the server-side step lock still serializes */
		}
	}
	// Only the tab that owns the lock removes it.
	function releaseLock() {
		try {
			if (readLock()?.owner === owner) deps.storage?.removeItem(LOCK_KEY);
		} catch {
			/* ignore */
		}
	}

	function record(p: SyncProgress) {
		state.progress = p;
		if (p.phase === 'collection' && p.pages !== null) collectionPages = p.pages;
		if (p.phase === 'wants' && p.pages !== null) wantsPages = p.pages;
		if (p.phase === 'wants' && collectionPages === null) collectionPages = 1;
		// Completed calls: folders 1, collection pages, wants pages, value 1. Unknown counts count as 1 page.
		const c = collectionPages ?? 1;
		const w = wantsPages ?? 1;
		const total = 1 + c + w + 1;
		const done =
			p.phase === 'folders'
				? 0
				: p.phase === 'collection'
					? 1 + (p.page - 1)
					: p.phase === 'wants'
						? 1 + c + (p.page - 1)
						: p.phase === 'value'
							? 1 + c + w
							: total;
		state.barMax = Math.max(state.barMax, Math.round((done / total) * 100));
	}

	async function run(opts: { auto: boolean }): Promise<void> {
		// Another tab is syncing: a manual run waits for the lock to clear (the server step lock still protects the
		// data); an automatic run stays out of the way.
		if (lockedElsewhere()) {
			if (opts.auto) return;
			for (let i = 0; i < LOCK_WAIT_MS / 250 && lockedElsewhere(); i++) await sleep(250);
		}
		const mine = (abort = new AbortController());
		const stopped = () => mine.signal.aborted;
		state.status = 'running';
		state.auto = opts.auto;
		if (!state.errorCode) {
			// A fresh run starts the bar over; a retry after an error keeps going from where it was.
			state.progress = null;
			collectionPages = null;
			wantsPages = null;
			state.barMax = 0;
		}
		state.errorCode = null;
		state.noToken = false;
		let busyTries = 0;
		try {
			for (;;) {
				touchLock();
				const claim = await deps.next(mine.signal);
				if (stopped()) return;
				let res = claim;
				if (claim.status === 200) {
					const step = (await claim.json()) as SyncStep & { urls: string[] };
					const responses: DiscogsAnswer[] = [];
					for (const url of step.urls) {
						responses.push(await deps.fetchDiscogs(url, mine.signal));
						if (stopped()) return;
					}
					res = await deps.post({ phase: step.phase, page: step.page, token: step.token }, responses, mine.signal);
					if (stopped()) return;
				}
				if (res.status === 401) {
					deps.onUnauthorized();
					return;
				}
				if (await isReconnectAnswer(res)) {
					state.status = 'idle';
					deps.onReconnect?.();
					return;
				}
				if (res.status === 409) {
					const body = (await res.json().catch(() => ({}))) as { error?: string };
					if (stopped()) return;
					if (body.error === 'no_token') {
						state.noToken = true;
						state.status = 'idle';
						return;
					}
					// busy: another step (another tab) is running; wait and ask again.
					if (++busyTries > BUSY_TRIES) throw new Error('busy');
					await sleep(BUSY_WAIT_MS);
					if (stopped()) return;
					continue;
				}
				if (!res.ok) throw new Error(String(res.status));
				const p = (await res.json()) as SyncProgress;
				if (stopped()) return;
				record(p);
				if (p.error) {
					state.errorCode = p.error;
					state.status = 'error';
					return;
				}
				if (p.phase === 'done') {
					state.status = 'done';
					await deps.onDone();
					return;
				}
			}
		} catch {
			if (!stopped()) {
				state.errorCode = 'unknown';
				state.status = 'error';
			}
		} finally {
			if (abort === mine) {
				releaseLock();
				if (state.status === 'running') state.status = 'idle';
			}
		}
	}

	return {
		/**
		 * Runs (or joins) the sync. While a run is in progress in this tab, calling it again returns the same promise;
		 * a `dl_sync_lock` timestamp in storage keeps other tabs from starting a parallel run.
		 */
		start(opts: { auto: boolean }): Promise<void> {
			if (current) return current;
			const p = run(opts).finally(() => {
				if (current === p) current = null;
			});
			current = p;
			return p;
		},
		/** Stops the loop (logout, account deletion, leaving the page); any answer in flight is ignored. */
		stop() {
			abort?.abort();
		}
	};
}
