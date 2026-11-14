// Maps Discogs search results and master versions to ReleaseSummary, and validates search input.
// Relative imports only (cron Worker shares this folder).
import { isBarcode } from '../../barcode';
import type { ReleaseSummary } from '../../types';
import { formatBucket } from './normalize';

const asRecord = (v: unknown): Record<string, unknown> =>
	typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const yearOf = (v: unknown): number | null => {
	const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseInt(v, 10) : NaN;
	return Number.isInteger(n) && n > 0 ? n : null;
};
const stripDisambiguation = (name: string) => name.replace(/\s*\(\d+\)$/, '').trim();

/** Search results carry "Artist - Title" in one field: split on the first " - ". */
export function splitArtistTitle(combined: string): { artist: string; title: string } {
	const i = combined.indexOf(' - ');
	if (i < 0) return { artist: '', title: combined.trim() };
	return { artist: stripDisambiguation(combined.slice(0, i)), title: combined.slice(i + 3).trim() };
}

/** `["Vinyl", "LP", "Album"]` -> bucket LP; the first entry is the format name, the rest its descriptions. */
function bucketFromStrings(parts: string[]) {
	const [name, ...descriptions] = parts;
	return formatBucket(name ? [{ name, descriptions }] : []);
}

function summary(
	id: number,
	masterId: unknown,
	title: string,
	artist: string,
	year: unknown,
	r: Record<string, unknown>,
	formatParts: string[],
	bucket: ReleaseSummary['format']
): ReleaseSummary {
	return {
		id,
		masterId: typeof masterId === 'number' && masterId > 0 ? masterId : null,
		title,
		artist,
		year: yearOf(year),
		country: nonEmpty(r.country),
		format: bucket,
		formatText: formatParts.join(', '),
		genres: asStrings(r.genre),
		styles: asStrings(r.style),
		label: Array.isArray(r.label) ? (asStrings(r.label)[0] ?? null) : nonEmpty(r.label),
		thumb: nonEmpty(r.thumb)
	};
}

/** One `/database/search` result. Returns null when it has no numeric release id. */
export function toSearchSummary(result: unknown): ReleaseSummary | null {
	const r = asRecord(result);
	if (typeof r.id !== 'number' || !Number.isInteger(r.id)) return null;
	const { artist, title } = splitArtistTitle(typeof r.title === 'string' ? r.title : '');
	const structured = Array.isArray(r.formats)
		? r.formats.map((f) => {
				const o = asRecord(f);
				return { name: typeof o.name === 'string' ? o.name : '', descriptions: asStrings(o.descriptions) };
			})
		: [];
	const parts = structured.length
		? [structured[0].name, ...structured[0].descriptions].filter(Boolean)
		: asStrings(r.format);
	const bucket = structured.length ? formatBucket(structured) : bucketFromStrings(parts);
	return summary(r.id, r.master_id, title, artist, r.year, r, parts, bucket);
}

/** One entry of `/masters/{id}/versions`; versions carry no artist, so it comes from the release itself. */
export function toVersionSummary(version: unknown, artist: string, masterId: number): ReleaseSummary | null {
	const v = asRecord(version);
	if (typeof v.id !== 'number' || !Number.isInteger(v.id)) return null;
	const parts = (typeof v.format === 'string' ? v.format : '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	return summary(v.id, masterId, typeof v.title === 'string' ? v.title : '', artist, v.released, v, parts, bucketFromStrings(parts));
}

export type SearchParams = { q: string } | { barcode: string };

/** `q` trimmed, 2-100 chars; or `barcode`, digits only, 8-14. Anything else is null (-> 400). */
export function parseSearchParams(p: URLSearchParams): SearchParams | null {
	const barcode = p.get('barcode');
	if (barcode !== null) return isBarcode(barcode) ? { barcode } : null;
	const q = p.get('q')?.trim();
	return q && q.length >= 2 && q.length <= 100 ? { q } : null;
}
