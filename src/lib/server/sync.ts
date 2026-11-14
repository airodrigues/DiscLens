// Resumable Discogs sync: one Discogs call per step, state kept in sync_state. Relative imports only.
import type { User } from '../types';
import {
	claimSyncStep,
	commitCollectionPage,
	commitFolders,
	commitValue,
	commitWantsPage,
	failSyncStep,
	getSyncState,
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
export const LOCK_TTL_MS = 10_000;

/** Another step for the same user is still running. */
export class SyncBusyError extends Error {
	constructor() {
		super('sync step already running');
		this.name = 'SyncBusyError';
	}
}

/** A failed Discogs call, reduced to a short stable code (never raw error text). */
class SyncFailure extends Error {
	code: string;
	constructor(code: string) {
		super(code);
		this.code = code;
	}
}

async function discogs<T>(client: DiscogsClient, path: string, query?: Record<string, string | number>): Promise<T> {
	try {
		return (await client.get<T>(path, query)).data;
	} catch (err) {
		if (err instanceof DiscogsError) {
			if (err.status === 429) throw new SyncFailure('rate_limited');
			if (err.status === 401) throw new SyncFailure('unauthorized');
			throw new SyncFailure(err.status >= 500 ? 'discogs_unavailable' : 'unknown');
		}
		throw new SyncFailure('discogs_unavailable'); // network failure
	}
}

interface Listing {
	pagination?: { pages?: number };
	releases?: unknown[];
	wants?: unknown[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const str = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
const hasReleaseId = (item: Record<string, unknown>): item is Record<string, unknown> & {
	basic_information: Record<string, unknown>;
} => isRecord(item.basic_information) && typeof item.basic_information.id === 'number';

function pageInfo(data: Listing, page: number) {
	const pages = Math.max(0, Math.floor(Number(data.pagination?.pages) || 0));
	return { pages, last: page >= pages };
}

/** Runs exactly one Discogs call and persists its result. Throws SyncBusyError when a step is in flight. */
export async function runSyncStep(db: D1Database, client: DiscogsClient, user: User): Promise<SyncProgress> {
	const start = Date.now();
	const state = await claimSyncStep(
		db,
		user.id,
		new Date(start).toISOString(),
		new Date(start - LOCK_TTL_MS).toISOString()
	);
	if (!state) throw new SyncBusyError();
	const name = encodeURIComponent(user.username);
	try {
		const now = new Date().toISOString();
		switch (state.phase) {
			case 'folders': {
				const data = await discogs<{ folders?: unknown[] }>(client, `/users/${name}/collection/folders`);
				// Folder 0 is Discogs' virtual "All"; the app has its own all-folders view.
				const folders = (data.folders ?? [])
					.filter(isRecord)
					.filter((f) => typeof f.id === 'number' && f.id !== 0)
					.map((f) => ({ id: f.id as number, name: str(f.name, String(f.id)), count: Number(f.count) || 0 }));
				await commitFolders(db, user.id, folders, { phase: 'collection', page: 1, pages: null }, now);
				break;
			}
			case 'collection': {
				const data = await discogs<Listing>(client, `/users/${name}/collection/folders/0/releases`, {
					per_page: PER_PAGE,
					page: state.page
				});
				const { pages, last } = pageInfo(data, state.page);
				const entries: CollectionEntry[] = [];
				for (const item of (data.releases ?? []).filter(isRecord)) {
					if (typeof item.instance_id !== 'number' || !hasReleaseId(item)) continue;
					entries.push({
						release: toReleaseSummary(item.basic_information),
						instanceId: item.instance_id,
						folderId: typeof item.folder_id === 'number' ? item.folder_id : 1,
						dateAdded: str(item.date_added, now)
					});
				}
				await commitCollectionPage(
					db,
					user.id,
					entries,
					{
						first: state.page === 1,
						last,
						next: last
							? { phase: 'wants', page: 1, pages: null }
							: { phase: 'collection', page: state.page + 1, pages }
					},
					now
				);
				break;
			}
			case 'wants': {
				const data = await discogs<Listing>(client, `/users/${name}/wants`, {
					per_page: PER_PAGE,
					page: state.page
				});
				const { pages, last } = pageInfo(data, state.page);
				const entries: WantEntry[] = [];
				for (const item of (data.wants ?? []).filter(isRecord)) {
					if (!hasReleaseId(item)) continue;
					entries.push({ release: toReleaseSummary(item.basic_information), dateAdded: str(item.date_added, now) });
				}
				await commitWantsPage(
					db,
					user.id,
					entries,
					{
						first: state.page === 1,
						last,
						next: last
							? { phase: 'value', page: 1, pages: null }
							: { phase: 'wants', page: state.page + 1, pages }
					},
					now
				);
				break;
			}
			case 'value': {
				const v = await discogs<{ minimum?: unknown; median?: unknown; maximum?: unknown }>(
					client,
					`/users/${name}/collection/value`
				);
				await commitValue(
					db,
					user.id,
					{ minimum: str(v.minimum, '-'), median: str(v.median, '-'), maximum: str(v.maximum, '-') },
					now
				);
				break;
			}
			case 'done':
				break; // claimSyncStep turns a finished sync into a fresh one, so this is unreachable
		}
	} catch (err) {
		const code = err instanceof SyncFailure ? err.code : 'unknown';
		await failSyncStep(db, user.id, code, new Date().toISOString());
		return { ...state, error: code };
	}
	return (await getSyncState(db, user.id))!;
}
