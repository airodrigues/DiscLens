// Reference (oracle) collection page: the old handler, which loaded the whole collection to build the filter menus.
import { getCollection, getFolders, PAGE_SIZE } from '../../src/lib/server/db/library';
import type { CollectionFilter, FormatBucket } from '../../src/lib/types';
import { byDecade, byFormat, byGenre, getAllCollection } from './reference-stats';

const FORMATS: FormatBucket[] = ['LP', '12"', '10"', '7"', 'CD', 'Cassette', 'Other'];

function positiveInt(raw: string | null): number | undefined {
	return raw !== null && /^\d{1,9}$/.test(raw) && Number(raw) >= 1 ? Number(raw) : undefined;
}

export async function referenceCollectionPage(db: D1Database, user: { id: number }, sp: URLSearchParams) {
	const [all, folders] = await Promise.all([getAllCollection(db, user.id), getFolders(db, user.id)]);
	const folder = positiveInt(sp.get('folder'));
	const format = FORMATS.find((f) => f === sp.get('format'));
	const decadeRaw = positiveInt(sp.get('decade'));
	const decade = decadeRaw !== undefined && decadeRaw % 10 === 0 && decadeRaw <= 2990 ? decadeRaw : undefined;
	const genre = sp.get('genre')?.trim().slice(0, 100) || undefined;
	const q = sp.get('q')?.trim().slice(0, 100) || undefined;
	const filter: CollectionFilter = {
		folderId: folders.some((f) => f.id === folder) ? folder : undefined,
		format,
		decade,
		genre,
		q,
		page: positiveInt(sp.get('page')) ?? 1
	};
	let { items, total } = await getCollection(db, user.id, filter);
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	let page = filter.page!;
	if (page > pages) {
		page = pages;
		({ items, total } = await getCollection(db, user.id, { ...filter, page }));
	}
	const formatCounts = byFormat(all);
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
		totalAll: all.length,
		page,
		pages,
		query,
		active: Object.values(query).some((v) => v !== ''),
		folders,
		formats: FORMATS.filter((f) => formatCounts.some((b) => b.label === f)).map((f) => ({ value: f, label: f })),
		decades: byDecade(all)
			.buckets.filter((b) => b.count > 0)
			.map((b) => ({ value: b.label.slice(0, -1), label: b.label })),
		genres: byGenre(all, Number.MAX_SAFE_INTEGER)
			.buckets.map((b) => b.label)
			.sort((a, b) => a.localeCompare(b))
			.map((g) => ({ value: g, label: g }))
	};
}
