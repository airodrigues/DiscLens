import type { CollectionFilter, FormatBucket, User } from '../types';
import { collectionStatements, getFolders, PAGE_SIZE, toCollectionPage } from './db/library';
import { filterOptionStatements, toFilterOptions } from './db/facets';

const FORMATS: FormatBucket[] = ['LP', '12"', '10"', '7"', 'CD', 'Cassette', 'Other'];

/** Positive integer from a query value, or undefined when absent or invalid. */
function positiveInt(raw: string | null): number | undefined {
	return raw !== null && /^\d{1,9}$/.test(raw) && Number(raw) >= 1 ? Number(raw) : undefined;
}

/**
 * The collection page: one D1 round trip for the folders, the page, the filtered total and the filter menus (distinct
 * formats, decades and genres by SQL, never the whole collection); a second one only for an out-of-range page number.
 */
export async function loadCollectionPage(db: D1Database, user: Pick<User, 'id'>, sp: URLSearchParams) {
	// Invalid values are ignored rather than rejected.
	const folder = positiveInt(sp.get('folder'));
	const format = FORMATS.find((f) => f === sp.get('format'));
	const decadeRaw = positiveInt(sp.get('decade'));
	const decade = decadeRaw !== undefined && decadeRaw % 10 === 0 && decadeRaw <= 2990 ? decadeRaw : undefined;
	const genre = sp.get('genre')?.trim().slice(0, 100) || undefined;
	const q = sp.get('q')?.trim().slice(0, 100) || undefined;

	// The folder filter is only valid for an existing folder, so the folders are read first inside the same batch and
	// the page is filtered afterwards in SQL: `folder` is checked against them in the common (valid) case below.
	const [foldersResult, ...rest] = await db.batch([
		db.prepare('SELECT id, name, count FROM folders WHERE user_id = ? ORDER BY id').bind(user.id),
		...collectionStatements(db, user.id, { folderId: folder, format, decade, genre, q, page: positiveInt(sp.get('page')) ?? 1 }),
		...filterOptionStatements(db, user.id)
	]);
	const folders = foldersResult.results as unknown as Awaited<ReturnType<typeof getFolders>>;
	const folderValid = folder !== undefined && folders.some((f) => f.id === folder);
	const filter: CollectionFilter = {
		folderId: folderValid ? folder : undefined,
		format,
		decade,
		genre,
		q,
		page: positiveInt(sp.get('page')) ?? 1
	};

	let { items, total } = toCollectionPage(rest.slice(0, 2));
	if (folder !== undefined && !folderValid) {
		// An unknown folder is ignored: the page read above used it, so read again without it.
		({ items, total } = toCollectionPage(await db.batch(collectionStatements(db, user.id, filter))));
	}
	const options = toFilterOptions(rest.slice(2));
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	let page = filter.page!;
	if (page > pages) {
		// Out-of-range page: show the last one instead of an empty screen.
		page = pages;
		({ items, total } = toCollectionPage(await db.batch(collectionStatements(db, user.id, { ...filter, page }))));
	}

	const query = {
		q: q ?? '',
		folder: filter.folderId === undefined ? '' : String(filter.folderId),
		format: format ?? '',
		decade: decade === undefined ? '' : String(decade),
		genre: genre ?? ''
	};

	return {
		items,
		total,
		totalAll: options.total,
		page,
		pages,
		query,
		active: Object.values(query).some((v) => v !== ''),
		folders,
		formats: FORMATS.filter((f) => options.formats.includes(f)).map((f) => ({ value: f, label: f })),
		decades: options.decades.map((d) => ({ value: String(d), label: `${d}s` })),
		genres: [...options.genres].sort((a, b) => a.localeCompare(b)).map((g) => ({ value: g, label: g }))
	};
}
