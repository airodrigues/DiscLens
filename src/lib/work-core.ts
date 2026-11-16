// The loop behind the browser worker (src/lib/work-driver.svelte.ts), free of SvelteKit and rune imports so it can be unit
// tested: everything environmental is passed in. It fetches the Discogs URLs the server handed out (countries and prices),
// at most 50 calls per rolling minute, and reports the answers back.

import type { CountryEvent } from './country-progress';
import { tracksText } from './tracks';

export interface WorkerTask {
	kind: 'enrich' | 'price';
	releaseId: number;
	url: string;
	/** The `curr_abbr` the URL was signed with; it travels back with the result. */
	currency: string;
	/** Enrich tasks: the collection instances of this release (see WorkTask in server/work.ts). */
	copies?: number;
}
export interface WorkerResult {
	kind: 'enrich' | 'price';
	releaseId: number;
	status: number;
	body: unknown;
	currency: string;
}

export interface WorkerDeps {
	/** Asks the server for up to 5 due tasks (empty when nothing is due) and the instant (ISO) to ask again when there are none. */
	next(): Promise<{ tasks: WorkerTask[]; nextAt?: string | null }>;
	/** One signed GET from this browser. Status 0 is a network failure or a Discogs 429; 401 a revoked token (see discogs-fetch.ts). */
	fetchDiscogs(url: string): Promise<{ status: number; body: unknown; probeOk?: boolean }>;
	/** One signed /oauth/identity GET with the normal two-strike rule (status 0 on the first failure, 401 on a second one 60 s later). Optional. */
	checkIdentity?(): Promise<{ status: number; body: unknown; probeOk?: boolean }>;
	/** Posts the results: 'unauthorized' when there is no session any more, 'reconnect' when the server flagged the account (Discogs refused its token), 'error' when it could not store them. */
	done(results: WorkerResult[]): Promise<'ok' | 'unauthorized' | 'reconnect' | 'error'>;
	/** Visible, online, no sync running (nor one that just ended), not on the Garimpo, and this tab holds the cross-tab lock. */
	canRun(): boolean;
	/** Discogs calls this whole tab (sync, Garimpo, probes and this worker) made in the last 60 s. Without it, only the worker's own count. */
	tabCalls?(): number;
	onUnauthorized?(): void;
	/** Discogs refused the token (a 401 the browser inferred): the worker stops; the app asks the person to reconnect. */
	onReconnect?(): void;
	/** After the server stored a batch: the countries it settled, for live screens (see countryEvent). */
	onEnriched?(events: CountryEvent[]): void;
	/** After the server stored results: the page data may have changed. */
	onApplied?(): void;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
}

/** At most this many Discogs calls in any rolling minute. Discogs allows 60 per person (per address); the other 10 stay for
 * the Garimpo, the sync and the public probe, so a first fill of the map is fast without hitting the limit. */
export const MAX_CALLS_PER_MINUTE = 50;
/** Only the worker is held to the tab's budget: it calls only while the tab's total (sync, Garimpo, probes and worker) is
 * below this. The sync waits for room below 55 before each call (waitForRoom); the Garimpo is not throttled (a few interactive calls). */
export const MAX_TAB_CALLS_PER_MINUTE = 50;
/** The worker keeps quiet this long after a sync ends, and a release it failed on is left alone this long. */
export const QUIET_AFTER_SYNC_MS = 60_000;
export const SKIP_FAILED_MS = 10 * 60_000;
/** Rounds that failed with a healthy public probe, at least a minute apart, before the identity check. */
const CONFIRMED_ROUNDS = 3;
const CONFIRM_GAP_MS = 60_000;
/** The identity check is repeated this long after a failure (the strike rule wants 60 s between failures). */
const IDENTITY_RETRY_MS = 61_000;
const TAB_RECHECK_MS = 1_000;
export const PAUSE_MS = 60_000;
/** The shortest and longest idle wait when the server says nothing is due (the server caps `nextAt` at an hour as well). */
export const IDLE_MS = 5 * 60_000;
export const MAX_IDLE_MS = 60 * 60_000;
/** While canRun() is false, look again this often. */
export const WAIT_MS = 2_000;
const WINDOW_MS = 60_000;

/** Only what the server stores (see applyWork): a full release answer can be tens of KB, five of them must stay far under the body cap. */
export function slimBody(body: unknown): unknown {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
	const b = body as Record<string, unknown>;
	return { id: b.id, country: b.country, lowest_price: b.lowest_price, num_for_sale: b.num_for_sale, tracks: tracksText(b.tracklist) };
}

/**
 * What the server will store for an enrich result, as a live event: a 200 that is the release asked for (its country, or
 * none), or a 404/410 (settled with no country). Mirrors applyWork; null for anything the server turns into a backoff.
 */
export function countryEvent(task: WorkerTask, result: WorkerResult): CountryEvent | null {
	if (task.kind !== 'enrich' || !(typeof task.copies === 'number' && task.copies > 0) || !/^[A-Z]{3}$/.test(result.currency)) return null;
	const b = result.body as Record<string, unknown> | null;
	const settled200 =
		result.status === 200 && typeof b === 'object' && b !== null && b.id === task.releaseId && Number.isInteger(b.num_for_sale) && (b.num_for_sale as number) >= 0;
	if (settled200) {
		const country = typeof b.country === 'string' && b.country ? b.country.slice(0, 120) : null;
		return { releaseId: task.releaseId, country, copies: task.copies };
	}
	return result.status === 404 || result.status === 410 ? { releaseId: task.releaseId, country: null, copies: task.copies } : null;
}

/** When the worker may run beyond visibility and the lock: quiet for a minute after a sync, and off while the Garimpo is open. */
export function createQuietGate(now: () => number = Date.now) {
	let quietUntil = 0;
	let paused = false;
	return {
		syncEnded() {
			quietUntil = now() + QUIET_AFTER_SYNC_MS;
		},
		setPaused(v: boolean) {
			paused = v;
		},
		open: () => !paused && now() >= quietUntil
	};
}

export function createWorker(deps: WorkerDeps) {
	const now = deps.now ?? Date.now;
	const rawSleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
	let stopped = false;
	let wakeUp: (() => void) | undefined;
	const calls: number[] = [];
	/** Releases whose call failed: not tried again for a while, even when the server hands them out first once more. */
	const skipUntil = new Map<number, number>();
	let running: Promise<void> | null = null;
	let confirmed = 0;
	let lastConfirmedAt = -Infinity;
	let identityDue = false;

	/** Sleeps, but `wake()` or `stop()` cut it short (the tab became visible again, the page is closing). */
	const sleep = (ms: number) =>
		Promise.race([
			rawSleep(ms),
			new Promise<void>((r) => {
				wakeUp = r;
			})
		]).then(() => {
			wakeUp = undefined;
		});

	/** Waits until a call fits in the rolling minute, then records it. */
	async function reserve() {
		for (;;) {
			const t = now();
			while (calls.length && calls[0] <= t - WINDOW_MS) calls.shift();
			const own = calls.length < MAX_CALLS_PER_MINUTE;
			if (own && (deps.tabCalls ? deps.tabCalls() : calls.length) < MAX_TAB_CALLS_PER_MINUTE) {
				calls.push(t);
				return;
			}
			await sleep(own ? TAB_RECHECK_MS : calls[0] + WINDOW_MS - t);
			if (stopped) return;
		}
	}

	/** The token looks refused: a 401 for a release no one can be blamed for. Posts it so the server flags the account. */
	async function reportRevoked(): Promise<void> {
		const outcome = await deps.done([{ kind: 'enrich', releaseId: 0, status: 401, body: null, currency: 'XXX' }]);
		stopped = true;
		if (outcome === 'unauthorized') deps.onUnauthorized?.();
		else deps.onReconnect?.();
	}

	/** Several rounds failed (probe healthy): asks Discogs who this token is. Only a failure repeated 60 s later flags the account. */
	async function identityCheck(): Promise<void> {
		await reserve();
		if (stopped || !deps.canRun()) return;
		const r = await deps.checkIdentity!();
		if (r.status === 0) return void (await sleep(IDENTITY_RETRY_MS));
		identityDue = false;
		confirmed = 0;
		if (r.status === 401) await reportRevoked();
	}

	async function round(): Promise<void> {
		if (identityDue && deps.checkIdentity) return identityCheck();
		const { tasks: offered, nextAt } = await deps.next();
		if (stopped) return;
		const tasks = offered.filter((t) => (skipUntil.get(t.releaseId) ?? 0) <= now());
		if (offered.length > 0 && tasks.length === 0) return void (await sleep(PAUSE_MS)); // all of them failed lately
		if (tasks.length === 0) {
			// Sleep until the server says something can be due (never under 5 minutes, never over an hour).
			const until = nextAt ? Date.parse(nextAt) - now() : IDLE_MS;
			return void (await sleep(Number.isFinite(until) ? Math.min(MAX_IDLE_MS, Math.max(IDLE_MS, until)) : IDLE_MS));
		}
		const results: WorkerResult[] = [];
		const events: CountryEvent[] = [];
		let pause = false;
		let revoked = false;
		for (const task of tasks) {
			if (stopped || !deps.canRun()) break;
			await reserve();
			if (stopped || !deps.canRun()) break; // the wait for a call slot can be long: look again
			const r = await deps.fetchDiscogs(task.url);
			if (r.status !== 0) {
				confirmed = 0;
				identityDue = false;
			}
			if (r.status === 0) {
				if (r.probeOk && now() - lastConfirmedAt >= CONFIRM_GAP_MS) {
					lastConfirmedAt = now();
					if (++confirmed >= CONFIRMED_ROUNDS) identityDue = true;
				}
				// Network failure or a Discogs 429 (no CORS headers): nothing is reported, wait a minute.
				pause = true;
				skipUntil.set(task.releaseId, now() + SKIP_FAILED_MS);
				break;
			}
			const result = { kind: task.kind, releaseId: task.releaseId, status: r.status, body: slimBody(r.body), currency: task.currency };
			results.push(result);
			const event = countryEvent(task, result);
			if (event) events.push(event);
			if (r.status === 401) {
				revoked = true;
				break;
			}
		}
		if (results.length) {
			const outcome = await deps.done(results);
			if (outcome === 'unauthorized') {
				stopped = true;
				deps.onUnauthorized?.();
				return;
			}
			if (outcome === 'reconnect' || revoked) {
				stopped = true;
				deps.onReconnect?.();
				return;
			}
			if (outcome === 'error') pause = true;
			else {
				if (events.length) deps.onEnriched?.(events);
				deps.onApplied?.();
			}
		}
		if (pause) await sleep(PAUSE_MS);
	}

	async function loop() {
		while (!stopped) {
			if (!deps.canRun()) {
				await sleep(WAIT_MS);
				continue;
			}
			try {
				await round();
			} catch {
				// Our own server unreachable, or any bug: never spin, never throw out of the loop.
				if (!stopped) await sleep(PAUSE_MS);
			}
		}
	}

	return {
		/** Runs until `stop()`; calling it again while running returns the same promise. */
		start(): Promise<void> {
			stopped = false;
			running ??= loop().finally(() => {
				running = null;
			});
			return running;
		},
		stop() {
			stopped = true;
			wakeUp?.();
		},
		/** Cuts an idle wait short, e.g. when the tab turns visible. */
		wake() {
			wakeUp?.();
		}
	};
}
