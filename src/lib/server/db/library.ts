import type {
	CollectionFilter,
	CollectionItem,
	CollectionValue,
	Folder,
	FormatBucket,
	WantItem
} from '../../types';
import { normalizeText } from '../../text';

export const PAGE_SIZE = 60;

interface ReleaseRow {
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
}

const RELEASE_COLS =
	'r.id, r.master_id, r.title, r.artist, r.year, r.country, r.format, r.format_text, r.genres, r.styles, r.label, r.thumb';
const COLLECTION_SELECT = `SELECT ${RELEASE_COLS}, ci.instance_id, ci.folder_id, ci.date_added
	FROM collection_items ci JOIN releases r ON r.id = ci.release_id`;

function parseList(json: string): string[] {
	try {
		const v: unknown = JSON.parse(json);
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
	} catch {
		return [];
	}
}

function toRelease(r: ReleaseRow) {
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

/** One page (60 items, 1-based `page`) of the user's collection plus the filtered total. */
export async function getCollection(
	db: D1Database,
	userId: number,
	f: CollectionFilter = {}
): Promise<{ items: CollectionItem[]; total: number }> {
	const { sql, params } = where(userId, f);
	const page = Number.isInteger(f.page) && f.page! >= 1 ? f.page! : 1;
	const [rows, count] = await db.batch([
		db
			.prepare(`${COLLECTION_SELECT} WHERE ${sql} ${ORDER} LIMIT ? OFFSET ?`)
			.bind(...params, PAGE_SIZE, (page - 1) * PAGE_SIZE),
		db
			.prepare(
				`SELECT COUNT(*) AS n FROM collection_items ci JOIN releases r ON r.id = ci.release_id WHERE ${sql}`
			)
			.bind(...params)
	]);
	return {
		items: (rows.results as unknown as CollectionRow[]).map(toCollectionItem),
		total: (count.results[0] as { n: number }).n
	};
}

/** The whole collection, unpaginated, for aggregations. */
export async function getAllCollection(db: D1Database, userId: number): Promise<CollectionItem[]> {
	const { results } = await db
		.prepare(`${COLLECTION_SELECT} WHERE ci.user_id = ? ${ORDER}`)
		.bind(userId)
		.all<CollectionRow>();
	return results.map(toCollectionItem);
}

/** Wantlist, newest first, with current price/copies for `currency` (null when unknown). */
export async function getWants(db: D1Database, userId: number, currency: string): Promise<WantItem[]> {
	const { results } = await db
		.prepare(
			`SELECT ${RELEASE_COLS}, w.date_added, p.lowest_price, p.num_for_sale
			 FROM wants w
			 JOIN releases r ON r.id = w.release_id
			 LEFT JOIN release_prices p ON p.release_id = r.id AND p.currency = ?
			 WHERE w.user_id = ?
			 ORDER BY w.date_added DESC, w.release_id`
		)
		.bind(currency, userId)
		.all<WantRow>();
	return results.map((r) => ({
		...toRelease(r),
		dateAdded: r.date_added,
		lowestPrice: r.lowest_price,
		numForSale: r.num_for_sale
	}));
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
		.prepare('SELECT minimum, median, maximum FROM collection_value WHERE user_id = ?')
		.bind(userId)
		.first<CollectionValue>();
}

export async function getRandomItem(db: D1Database, userId: number): Promise<CollectionItem | null> {
	const row = await db
		.prepare(`${COLLECTION_SELECT} WHERE ci.user_id = ? ORDER BY RANDOM() LIMIT 1`)
		.bind(userId)
		.first<CollectionRow>();
	return row ? toCollectionItem(row) : null;
}

export async function getCounts(
	db: D1Database,
	userId: number
): Promise<{ collection: number; wants: number }> {
	const [c, w] = await db.batch<{ n: number }>([
		db.prepare('SELECT COUNT(*) AS n FROM collection_items WHERE user_id = ?').bind(userId),
		db.prepare('SELECT COUNT(*) AS n FROM wants WHERE user_id = ?').bind(userId)
	]);
	return { collection: c.results[0]?.n ?? 0, wants: w.results[0]?.n ?? 0 };
}
