// Resumable Discogs sync, driven by the browser: the server claims a step and signs its URLs, the browser calls Discogs, and the server validates and stores what came back. State in sync_state. Relative imports only.
import type { User } from '../types';
import {
	claimSyncStep,
	commitCollectionPage,
	commitFolders,
	commitValue,
	clearUserPrices,
	commitWantsPage,
	failSyncStep,
	getSyncState,
	restartSync,
	type CollectionEntry,
	type WantEntry
} from './db/sync';
import { toReleaseSummary } from './discogs/normalize';
import type { DiscogsQuery } from './discogs/sign';

export type SyncPhase = 'folders' | 'collection' | 'wants' | 'value' | 'done';
export interface SyncProgress {
	phase: SyncPhase;
	page: number;
	pages: number | null;
	error: string | null;
}

export const PER_PAGE = 100;
/** A step lock older than this is considered abandoned (the Worker died mid-step). */
export const LOCK_TTL_MS = 30_000;
/** An unfinished sync not touched for this long restarts from `folders` instead of resuming. */
export const RESUME_MAX_AGE_MS = 15 * 60_000;

/** Another step for the same user is running, or took over this step's lock. */
export class SyncBusyError extends Error {
	constructor() {
		super('sync step already running');
		this.name = 'SyncBusyError';
	}
}

/** A failed step, reduced to a short stable code (never raw error text). */
class SyncFailure extends Error {
	code: string;
	/** HTTP status of the failed Discogs call, when there was one. */
	status?: number;
	constructor(code: string, status?: number) {
		super(code);
		this.code = code;
		this.status = status;
	}
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const invalid = () => new SyncFailure('unknown');

/**
 * Validates a listing response before anything is written. A page is valid when `pagination.page` is the
 * page asked for, `pagination.items` is a count, the list exists, and either `pages >= 1` or the list is
 * genuinely empty (`items === 0`). Anything else (an unexpected 200 body) fails the step: it must never be
 * read as "no more data", because the end of a phase sweeps rows that were not seen.
 */
function listing(data: unknown, page: number, key: 'releases' | 'wants') {
	if (!isRecord(data) || !isRecord(data.pagination)) throw invalid();
	const { page: got, pages, items: total } = data.pagination;
	const list = data[key];
	if (got !== page || !isInt(pages) || pages < 0 || !isInt(total) || total < 0 || !Array.isArray(list)) throw invalid();
	if (pages < 1 && !(total === 0 && list.length === 0)) throw invalid();
	if (page > Math.max(pages, 1)) throw invalid();
	return { rows: list, total, pages: Math.max(pages, 1), last: page >= pages };
}

/** An item must carry its ids; one that does not fails the whole step (it would be swept as unseen). */
function basicOf(item: unknown): Rec {
	if (!isRecord(item) || !isRecord(item.basic_information) || !isInt(item.basic_information.id)) throw invalid();
	return item.basic_information;
}


export type Signer = (path: string, query: DiscogsQuery) => Promise<string>;
export interface SyncResponse {
	status: number;
	body: unknown;
}

/** Maps the HTTP status the browser saw to a failure; null for a 2xx. Status 0 is a network error (a Discogs 429 shows up as one). */
function failureOf(status: number): SyncFailure | null {
	if (!isInt(status)) throw invalid();
	if (status >= 200 && status < 300) return null;
	if (status === 401) return new SyncFailure('unauthorized', 401);
	if (status === 429 || status === 0) return new SyncFailure('rate_limited', status);
	return new SyncFailure(status >= 500 ? 'discogs_unavailable' : 'unknown', status);
}

/**
 * Claims the step lock and returns the signed Discogs URLs the browser must call for the current step (the folders step
 * also reads the profile, to refresh the currency). `'busy'` when another step holds the lock. `nowMs` is injectable for tests.
 */
export async function nextSyncRequests(
	db: D1Database,
	user: User,
	signer: Signer,
	nowMs: number = Date.now()
): Promise<{ phase: SyncPhase; page: number; urls: string[] } | 'busy'> {
	const lock = new Date(nowMs).toISOString();
	const state = await claimSyncStep(
		db,
		user.id,
		lock,
		new Date(nowMs - LOCK_TTL_MS).toISOString(),
		new Date(nowMs - RESUME_MAX_AGE_MS).toISOString()
	);
	if (!state) return 'busy';
	const me = `/users/${encodeURIComponent(user.username)}`;
	const paged = { per_page: PER_PAGE, page: state.page };
	try {
		switch (state.phase) {
			case 'folders':
				return {
					phase: state.phase,
					page: state.page,
					urls: [await signer(me, {}), await signer(`${me}/collection/folders`, {})]
				};
			case 'collection':
				return { phase: state.phase, page: state.page, urls: [await signer(`${me}/collection/folders/0/releases`, paged)] };
			case 'wants':
				return { phase: state.phase, page: state.page, urls: [await signer(`${me}/wants`, paged)] };
			default:
				return { phase: state.phase, page: state.page, urls: [await signer(`${me}/collection/value`, {})] };
		}
	} catch (err) {
		await failSyncStep(db, user.id, 'unknown', lock, lock); // do not hold the lock for a step that never left
		throw err;
	}
}

/**
 * At the start of a sync, takes the currency from the Discogs profile the browser fetched (it changes when the user changes it on
 * Discogs; the login stored it only once). Best effort: a failed or odd answer is ignored, the sync goes on. A changed currency deletes
 * the user's prices, snapshots and backoff in the same batch, so nothing in the old currency is ever shown or mixed.
 */
async function refreshCurrency(db: D1Database, userId: number, profile: SyncResponse | undefined): Promise<void> {
	try {
		if (!profile || failureOf(profile.status) || !isRecord(profile.body)) return;
		const currency = profile.body.curr_abbr;
		if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return;
		const current = await db.prepare('SELECT currency FROM users WHERE id = ?').bind(userId).first<{ currency: string }>();
		if (!current || current.currency === currency) return;
		await db.batch([...clearUserPrices(db, userId), db.prepare('UPDATE users SET currency = ? WHERE id = ?').bind(currency, userId)]);
	} catch {
		// The profile is a nicety; the folders response next to it reports a real problem (revoked token, rate limit).
	}
}

/**
 * Validates what the browser brought back for the claimed step and persists it. Throws SyncBusyError when `step` is not the
 * phase and page that holds the lock (or the lock was lost). A bad response fails the step with a short code (the lock is released,
 * the same step is retried next time). `nowMs` is injectable for tests.
 */
export async function applySyncResponses(
	db: D1Database,
	user: User,
	step: { phase: SyncPhase; page: number },
	responses: SyncResponse[],
	nowMs: number = Date.now()
): Promise<SyncProgress> {
	const row = await db
		.prepare('SELECT phase, page, pages, locked_at FROM sync_state WHERE user_id = ?')
		.bind(user.id)
		.first<{ phase: string; page: number; pages: number | null; locked_at: string | null }>();
	if (!row || !row.locked_at || row.phase !== step.phase || row.page !== step.page) throw new SyncBusyError();
	// The stored lock is the fence of every write below, exactly as when one request did both halves.
	const lock = row.locked_at;
	const now = new Date(nowMs).toISOString();
	const state = { phase: row.phase as SyncPhase, page: row.page, pages: row.pages };
	let applied = true;
	try {
		const phase = state.phase;
		if (phase === 'done' || !Array.isArray(responses) || responses.length !== (phase === 'folders' ? 2 : 1)) throw invalid();
		if (phase === 'folders') await refreshCurrency(db, user.id, responses[0]);
		const last = responses[responses.length - 1];
		if (!isRecord(last)) throw invalid();
		const failure = failureOf(last.status);
		if (failure) throw failure;
		const data = last.body;
		switch (phase) {
			case 'folders': {
				// A body without a folders array must never read as "no folders": that would wipe the user's folders.
				if (!isRecord(data) || !Array.isArray(data.folders)) throw invalid();
				// Folder 0 is Discogs' virtual "All"; the app has its own all-folders view.
				const folders = data.folders
					.filter(isRecord)
					.filter((f) => isInt(f.id) && f.id !== 0)
					.map((f) => ({ id: f.id as number, name: str(f.name, String(f.id)), count: Number(f.count) || 0 }));
				applied = await commitFolders(db, user.id, folders, { phase: 'collection', page: 1, pages: null }, now, lock);
				break;
			}
			case 'collection': {
				const { rows, total, pages, last: isLast } = listing(data, state.page, 'releases');
				const entries: CollectionEntry[] = rows.map((item) => {
					const basic = basicOf(item);
					const r = item as Rec;
					if (!isInt(r.instance_id)) throw invalid();
					return {
						release: toReleaseSummary(basic),
						instanceId: r.instance_id,
						folderId: isInt(r.folder_id) ? r.folder_id : 1,
						dateAdded: str(r.date_added, now)
					};
				});
				applied = await commitCollectionPage(
					db,
					user.id,
					entries,
					{
						first: state.page === 1,
						last: isLast,
						total,
						next: isLast
							? { phase: 'wants', page: 1, pages: null }
							: { phase: 'collection', page: state.page + 1, pages }
					},
					now,
					lock
				);
				break;
			}
			case 'wants': {
				const { rows, total, pages, last: isLast } = listing(data, state.page, 'wants');
				const entries: WantEntry[] = rows.map((item) => ({
					release: toReleaseSummary(basicOf(item)),
					dateAdded: str((item as Rec).date_added, now)
				}));
				applied = await commitWantsPage(
					db,
					user.id,
					entries,
					{
						first: state.page === 1,
						last: isLast,
						total,
						next: isLast
							? { phase: 'value', page: 1, pages: null }
							: { phase: 'wants', page: state.page + 1, pages }
					},
					now,
					lock
				);
				break;
			}
			case 'value': {
				if (!isRecord(data) || !isText(data.minimum) || !isText(data.median) || !isText(data.maximum)) throw invalid();
				applied = await commitValue(db, user.id, { minimum: data.minimum, median: data.median, maximum: data.maximum }, now, lock);
				break;
			}
		}
	} catch (err) {
		const code = err instanceof SyncFailure ? err.code : 'unknown';
		// A page beyond the first that no longer exists means the list shrank mid-sync: retrying it would
		// never succeed, so the sync starts over from the folders (the next step) instead of reporting an error, at most MAX_RESTARTS times.
		if (
			err instanceof SyncFailure &&
			err.status === 404 &&
			state.page > 1 &&
			(state.phase === 'collection' || state.phase === 'wants')
		) {
			const outcome = await restartSync(db, user.id, now, lock);
			if (outcome === 'lost') throw new SyncBusyError();
			if (outcome === 'restarted') return { phase: 'folders', page: 1, pages: null, error: null };
			// 'limit': the list keeps shrinking; stop restarting and fail like any other step.
		}
		await failSyncStep(db, user.id, code, now, lock);
		return { ...state, error: code };
	}
	if (!applied) throw new SyncBusyError();
	return (await getSyncState(db, user.id))!;
}
