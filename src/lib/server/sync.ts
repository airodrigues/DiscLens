// Resumable Discogs sync: one Discogs call per step, state kept in sync_state. Relative imports only.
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
import { DiscogsError, type DiscogsClient } from './discogs/client';
import { toReleaseSummary } from './discogs/normalize';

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

async function discogs<T>(client: DiscogsClient, path: string, query?: Record<string, string | number>): Promise<T> {
	try {
		return (await client.get<T>(path, query)).data;
	} catch (err) {
		if (err instanceof DiscogsError) {
			if (err.status === 429) throw new SyncFailure('rate_limited');
			if (err.status === 401) throw new SyncFailure('unauthorized');
			throw new SyncFailure(err.status >= 500 ? 'discogs_unavailable' : 'unknown', err.status);
		}
		throw new SyncFailure('discogs_unavailable'); // network failure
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

/**
 * At the start of a sync, takes the currency from the Discogs profile (it changes when the user changes it on Discogs;
 * the login stored it only once). Best effort: a failed or odd answer is ignored, the sync goes on. A changed currency deletes the user's
 * prices, snapshots and backoff in the same batch, so nothing in the old currency is ever shown or mixed.
 */
async function refreshCurrency(db: D1Database, client: DiscogsClient, userId: number, name: string): Promise<void> {
	try {
		const { data } = await client.get<{ curr_abbr?: unknown }>(`/users/${name}`);
		const currency = data?.curr_abbr;
		if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return;
		const current = await db.prepare('SELECT currency FROM users WHERE id = ?').bind(userId).first<{ currency: string }>();
		if (!current || current.currency === currency) return;
		await db.batch([...clearUserPrices(db, userId), db.prepare('UPDATE users SET currency = ? WHERE id = ?').bind(currency, userId)]);
	} catch {
		// The profile is a nicety; the folders call right after reports a real problem (revoked token, rate limit).
	}
}

/**
 * Runs one Discogs call (the folders step makes one more, the profile, to refresh the currency) and persists its result. Throws SyncBusyError when another step is in
 * flight or took over this step's lock. `nowMs` is injectable for tests.
 */
export async function runSyncStep(
	db: D1Database,
	client: DiscogsClient,
	user: User,
	nowMs: number = Date.now()
): Promise<SyncProgress> {
	const lock = new Date(nowMs).toISOString();
	const state = await claimSyncStep(
		db,
		user.id,
		lock,
		new Date(nowMs - LOCK_TTL_MS).toISOString(),
		new Date(nowMs - RESUME_MAX_AGE_MS).toISOString()
	);
	if (!state) throw new SyncBusyError();
	const name = encodeURIComponent(user.username);
	let applied = true;
	try {
		switch (state.phase) {
			case 'folders': {
				await refreshCurrency(db, client, user.id, name);
				const data = await discogs<unknown>(client, `/users/${name}/collection/folders`);
				// A body without a folders array must never read as "no folders": that would wipe the user's folders.
				if (!isRecord(data) || !Array.isArray(data.folders)) throw invalid();
				// Folder 0 is Discogs' virtual "All"; the app has its own all-folders view.
				const folders = data.folders
					.filter(isRecord)
					.filter((f) => isInt(f.id) && f.id !== 0)
					.map((f) => ({ id: f.id as number, name: str(f.name, String(f.id)), count: Number(f.count) || 0 }));
				applied = await commitFolders(db, user.id, folders, { phase: 'collection', page: 1, pages: null }, lock, lock);
				break;
			}
			case 'collection': {
				const data = await discogs<unknown>(client, `/users/${name}/collection/folders/0/releases`, {
					per_page: PER_PAGE,
					page: state.page
				});
				const { rows, total, pages, last } = listing(data, state.page, 'releases');
				const entries: CollectionEntry[] = rows.map((item) => {
					const basic = basicOf(item);
					const r = item as Rec;
					if (!isInt(r.instance_id)) throw invalid();
					return {
						release: toReleaseSummary(basic),
						instanceId: r.instance_id,
						folderId: isInt(r.folder_id) ? r.folder_id : 1,
						dateAdded: str(r.date_added, lock)
					};
				});
				applied = await commitCollectionPage(
					db,
					user.id,
					entries,
					{
						first: state.page === 1,
						last,
						total,
						next: last
							? { phase: 'wants', page: 1, pages: null }
							: { phase: 'collection', page: state.page + 1, pages }
					},
					lock,
					lock
				);
				break;
			}
			case 'wants': {
				const data = await discogs<unknown>(client, `/users/${name}/wants`, {
					per_page: PER_PAGE,
					page: state.page
				});
				const { rows, total, pages, last } = listing(data, state.page, 'wants');
				const entries: WantEntry[] = rows.map((item) => ({
					release: toReleaseSummary(basicOf(item)),
					dateAdded: str((item as Rec).date_added, lock)
				}));
				applied = await commitWantsPage(
					db,
					user.id,
					entries,
					{
						first: state.page === 1,
						last,
						total,
						next: last
							? { phase: 'value', page: 1, pages: null }
							: { phase: 'wants', page: state.page + 1, pages }
					},
					lock,
					lock
				);
				break;
			}
			case 'value': {
				const v = await discogs<unknown>(client, `/users/${name}/collection/value`);
				if (!isRecord(v) || !isText(v.minimum) || !isText(v.median) || !isText(v.maximum)) throw invalid();
				applied = await commitValue(db, user.id, { minimum: v.minimum, median: v.median, maximum: v.maximum }, lock, lock);
				break;
			}
			case 'done':
				break; // claimSyncStep turns a finished sync into a fresh one, so this is unreachable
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
			const outcome = await restartSync(db, user.id, lock, lock);
			if (outcome === 'lost') throw new SyncBusyError();
			if (outcome === 'restarted') return { phase: 'folders', page: 1, pages: null, error: null };
			// 'limit': the list keeps shrinking; stop restarting and fail like any other step.
		}
		await failSyncStep(db, user.id, code, lock, lock);
		return { ...state, error: code };
	}
	if (!applied) throw new SyncBusyError();
	return (await getSyncState(db, user.id))!;
}
