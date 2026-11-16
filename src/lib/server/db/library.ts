import type {
	BadgeState,
	CollectionFilter,
	CollectionItem,
	CollectionValue,
	Folder,
	FormatBucket,
	WantItem
} from '../../types';
import { normalizeText } from '../../text';
import { BADGE_COLUMNS, ensureBadge, readBadge, type BadgeStateRow } from './badge';

export const PAGE_SIZE = 60;

export interface ReleaseRow {
	id: number;
	master_id: number | null;
	title: string;
	artist: string;
	year: number | null;
	country: string | null;
	format: string;
	format_text: string;
	genres: string;
	styles: string;
	label: string | null;
	thumb: string | null;
}
interface CollectionRow extends ReleaseRow {
	instance_id: number;
	folder_id: number;
	date_added: string;
}
interface WantRow extends ReleaseRow {
	date_added: string;
	lowest_price: number | null;
	num_for_sale: number | null;
	checked_at: string | null;
}

export const RELEASE_COLS =
	'r.id, r.master_id, r.title, r.artist, r.year, r.country, r.format, r.format_text, r.genres, r.styles, r.label, r.thumb';
const COLLECTION_SELECT = `SELECT ${RELEASE_COLS}, ci.instance_id, ci.folder_id, ci.date_added
	FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id`;

function parseList(json: string): string[] {
	try {
		const v: unknown = JSON.parse(json);
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
	} catch {
		return [];
	}
}

export function toRelease(r: ReleaseRow) {
	return {
		id: r.id,
		masterId: r.master_id,
		title: r.title,
		artist: r.artist,
		year: r.year,
		country: r.country,
		format: r.format as FormatBucket,
		formatText: r.format_text,
		genres: parseList(r.genres),
		styles: parseList(r.styles),
		label: r.label,
		thumb: r.thumb
	};
}

function toCollectionItem(r: CollectionRow): CollectionItem {
	return { ...toRelease(r), instanceId: r.instance_id, folderId: r.folder_id, dateAdded: r.date_added };
}

const ORDER = 'ORDER BY r.artist COLLATE NOCASE, r.title COLLATE NOCASE, ci.instance_id';

function escapeLike(s: string): string {
	return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function where(userId: number, f: CollectionFilter): { sql: string; params: (string | number)[] } {
	const clauses = ['ci.user_id = ?'];
	const params: (string | number)[] = [userId];
	if (f.folderId !== undefined) {
		clauses.push('ci.folder_id = ?');
		params.push(f.folderId);
	}
	if (f.format !== undefined) {
		clauses.push('r.format = ?');
		params.push(f.format);
	}
	if (f.decade !== undefined) {
		clauses.push('r.year >= ? AND r.year < ?');
		params.push(f.decade, f.decade + 10);
	}
	if (f.genre !== undefined) {
		clauses.push('EXISTS (SELECT 1 FROM json_each(r.genres) WHERE json_each.value = ?)');
		params.push(f.genre);
	}
	for (const term of normalizeText(f.q ?? '').split(' ')) {
		if (!term) continue;
		clauses.push("r.search_text LIKE ? ESCAPE '\\'");
		params.push(`%${escapeLike(term)}%`);
	}
	return { sql: clauses.join(' AND '), params };
}

/** The two statements behind one page of the collection: the page itself and the filtered total. */
export function collectionStatements(db: D1Database, userId: number, f: CollectionFilter = {}): D1PreparedStatement[] {
	const { sql, params } = where(userId, f);
	const page = Number.isInteger(f.page) && f.page! >= 1 ? f.page! : 1;
	return [
		db.prepare(`${COLLECTION_SELECT} WHERE ${sql} ${ORDER} LIMIT ? OFFSET ?`).bind(...params, PAGE_SIZE, (page - 1) * PAGE_SIZE),
		db.prepare(`SELECT COUNT(*) AS n FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id WHERE ${sql}`).bind(...params)
	];
}

/** Reads the results of collectionStatements. */
export function toCollectionPage(results: Array<{ results: unknown[] }>): { items: CollectionItem[]; total: number } {
	const [rows, count] = results;
	return { items: (rows.results as CollectionRow[]).map(toCollectionItem), total: (count.results[0] as { n: number }).n };
}

/** One page (60 items, 1-based `page`) of the user's collection plus the filtered total. */
export async function getCollection(
	db: D1Database,
	userId: number,
	f: CollectionFilter = {}
): Promise<{ items: CollectionItem[]; total: number }> {
	return toCollectionPage(await db.batch(collectionStatements(db, userId, f)));
}

const WANT_SELECT = `SELECT ${RELEASE_COLS}, w.date_added, p.lowest_price, p.num_for_sale, p.checked_at
	FROM wants w
	JOIN releases r ON r.user_id = w.user_id AND r.id = w.release_id
	LEFT JOIN release_prices p ON p.user_id = w.user_id AND p.release_id = r.id`;

function toWantItem(r: WantRow): WantItem {
	return { ...toRelease(r), dateAdded: r.date_added, lowestPrice: r.lowest_price, numForSale: r.num_for_sale, priceCheckedAt: r.checked_at };
}

/** Wantlist, newest first, with the user's current price/copies (null when unknown; prices are always in the user's currency). */
export async function getWants(db: D1Database, userId: number): Promise<WantItem[]> {
	const { results } = await db
		.prepare(`${WANT_SELECT} WHERE w.user_id = ?1 ORDER BY w.date_added DESC, w.release_id`)
		.bind(userId)
		.all<WantRow>();
	return results.map(toWantItem);
}

/** The given wants only (same shape and order as getWants); the ids travel as one JSON bound parameter. */
export async function getWantsByIds(db: D1Database, userId: number, releaseIds: number[]): Promise<WantItem[]> {
	if (releaseIds.length === 0) return [];
	const { results } = await db
		.prepare(
			`${WANT_SELECT} WHERE w.user_id = ?1 AND w.release_id IN (SELECT value FROM json_each(?2))
			 ORDER BY w.date_added DESC, w.release_id`
		)
		.bind(userId, JSON.stringify(releaseIds))
		.all<WantRow>();
	return results.map(toWantItem);
}

export async function getFolders(db: D1Database, userId: number): Promise<Folder[]> {
	const { results } = await db
		.prepare('SELECT id, name, count FROM folders WHERE user_id = ? ORDER BY id')
		.bind(userId)
		.all<Folder>();
	return results;
}

export async function getCollectionValue(db: D1Database, userId: number): Promise<CollectionValue | null> {
	return db
		.prepare('SELECT minimum, median, maximum, fetched_at AS fetchedAt FROM collection_value WHERE user_id = ?')
		.bind(userId)
		.first<CollectionValue>();
}

export async function getRandomItem(db: D1Database, userId: number): Promise<CollectionItem | null> {
	// The random pick is made on the primary-key index alone; only the chosen row is joined to its release.
	const row = await db
		.prepare(
			`${COLLECTION_SELECT}
			 WHERE ci.user_id = ?1 AND ci.instance_id = (SELECT instance_id FROM collection_items WHERE user_id = ?1 ORDER BY RANDOM() LIMIT 1)`
		)
		.bind(userId)
		.first<CollectionRow>();
	return row ? toCollectionItem(row) : null;
}

/** What every signed-in page needs: the two list sizes, the last sync time and the badge, in one statement and one round trip. */
export async function getShell(
	db: D1Database,
	userId: number
): Promise<{ counts: { collection: number; wants: number }; lastSyncAt: string | null; badge: BadgeState; reconnectNeeded: boolean }> {
	const row = await db
		.prepare(
			`SELECT (SELECT COUNT(*) FROM collection_items WHERE user_id = ?1) AS collection,
				(SELECT COUNT(*) FROM wants WHERE user_id = ?1) AS wants,
				u.last_sync_at, u.reconnect_needed_at, u.badge_at, ${BADGE_COLUMNS.split(', ').map((c) => 'u.' + c).join(', ')}
			 FROM (SELECT 1) LEFT JOIN users u ON u.id = ?1`
		)
		.bind(userId)
		.first<{ collection: number; wants: number; reconnect_needed_at: string | null } & BadgeStateRow>();
	// An unknown user has last_sync_at null, so ensureBadge leaves it alone.
	const ready = row ? await ensureBadge(db, userId, row, row.collection) : row;
	return {
		counts: { collection: row?.collection ?? 0, wants: row?.wants ?? 0 },
		lastSyncAt: row?.last_sync_at ?? null,
		reconnectNeeded: !!row?.reconnect_needed_at,
		badge: ready ? readBadge(ready) : { badge: null, seenGenre: null }
	};
}
