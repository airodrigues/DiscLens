// Local copy of the user's collection and wantlist (IndexedDB), so Garimpo can answer "já tenho / está na
// wantlist" without a network. Browser-only apart from `searchLocal`, which is pure. Relative imports only.
import type { LibraryEntry } from '../match';
import { isExpired } from './age';
import { savePredatesWipe } from './guard';
import { normalizeText } from '../text';

const DB_NAME = 'disclens';
const DB_VERSION = 1;
const LIBRARY = 'library';
const META = 'meta';
const META_KEY = 'current';
// When the copy was last wiped. Lives in IndexedDB so every tab sees it and a save can check it inside its transaction.
const WIPED_KEY = 'wipedAt';
const MAX_RESULTS = 20;

export interface LibraryMeta {
	userId: number;
	savedAt: number;
}

/** Entries whose title+artist contain every whitespace-separated term of `q` (accent/case-insensitive). */
export function searchLocal(entries: LibraryEntry[], q: string): LibraryEntry[] {
	const terms = normalizeText(q).split(' ').filter(Boolean);
	// Barcodes are not stored, so a number-only query can only be a barcode lookup: never a match.
	if (terms.length === 0 || terms.every((t) => /^\d+$/.test(t))) return [];
	return entries
		.filter((e) => {
			const haystack = normalizeText(`${e.title} ${e.artist}`);
			return terms.every((t) => haystack.includes(t));
		})
		.sort(
			(a, b) =>
				Number(a.status === 'want') - Number(b.status === 'want') ||
				normalizeText(a.title).localeCompare(normalizeText(b.title))
		)
		.slice(0, MAX_RESULTS);
}

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(LIBRARY)) db.createObjectStore(LIBRARY, { keyPath: 'releaseId' });
			if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
		req.onblocked = () => reject(new Error('blocked'));
	});
}

/** Runs `work` in one transaction over both stores and resolves with its result once the transaction commits. */
async function transact<T>(mode: IDBTransactionMode, work: (library: IDBObjectStore, meta: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
	const db = await open();
	try {
		return await new Promise<T | undefined>((resolve, reject) => {
			const tx = db.transaction([LIBRARY, META], mode);
			const req = work(tx.objectStore(LIBRARY), tx.objectStore(META));
			tx.oncomplete = () => resolve(req ? req.result : undefined);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error ?? new Error('aborted'));
		});
	} finally {
		db.close();
	}
}

/**
 * Replaces the whole stored copy in one transaction. Never throws: no storage means no offline copy.
 * `startedAt` is when the download of `entries` began: when the copy was wiped at or after that moment (logout in
 * this or another tab while the download was in flight) nothing is written, decided inside the same transaction.
 */
export async function saveLibrary(entries: LibraryEntry[], userId: number, startedAt?: number): Promise<void> {
	try {
		await transact('readwrite', (library, meta) => {
			const wiped = meta.get(WIPED_KEY);
			wiped.onsuccess = () => {
				if (savePredatesWipe(wiped.result, startedAt)) return;
				library.clear();
				for (const e of entries) library.put(e);
				meta.put({ userId, savedAt: Date.now() } satisfies LibraryMeta, META_KEY);
			};
		});
	} catch {
		// private mode, quota or blocked storage
	}
}

/** What the stored copy belongs to and when it was saved; null when there is none. */
export async function libraryMeta(): Promise<LibraryMeta | null> {
	try {
		return ((await transact('readonly', (_library, meta) => meta.get(META_KEY))) as LibraryMeta | undefined) ?? null;
	} catch {
		return null;
	}
}

/** The stored copy, or [] when there is none, it is over 30 days old or it belongs to another account (both deleted). */
export async function loadLibrary(userId: number): Promise<LibraryEntry[]> {
	try {
		const meta = await libraryMeta();
		if (!meta) return [];
		if (meta.userId !== userId || isExpired(meta.savedAt)) {
			await clearLibrary();
			return [];
		}
		return ((await transact('readonly', (library) => library.getAll())) as LibraryEntry[] | undefined) ?? [];
	} catch {
		return [];
	}
}

/** Deletes the stored copy (logout, account deletion, another account, expiry). Never throws. */
export async function clearLibrary(): Promise<void> {
	try {
		await transact('readwrite', (library, meta) => {
			library.clear();
			meta.delete(META_KEY);
			meta.put(Date.now(), WIPED_KEY);
		});
	} catch {
		// nothing stored, or storage unavailable
	}
}
