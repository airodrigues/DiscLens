// Turns Discogs `basic_information` into our ReleaseSummary. Relative imports only (cron Worker shares this).
import type { FormatBucket, ReleaseSummary } from '../../types';

interface Format {
	name: string;
	descriptions?: string[];
}

/** Buckets the first format of a release: LP, 12", 10", 7", CD, Cassette or Other. */
export function formatBucket(formats: Format[]): FormatBucket {
	const first = formats[0];
	if (!first) return 'Other';
	if (first.name === 'CD') return 'CD';
	if (first.name === 'Cassette') return 'Cassette';
	if (first.name === 'Vinyl') {
		const d = first.descriptions ?? [];
		if (d.includes('LP')) return 'LP';
		for (const size of ['7"', '10"', '12"'] as const) if (d.includes(size)) return size;
	}
	return 'Other';
}

const asRecord = (v: unknown): Record<string, unknown> =>
	typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const asArray = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(asRecord) : []);

/** Discogs tells same-named artists apart with a numeric suffix: "Nirvana (2)". */
const stripDisambiguation = (name: string) => name.replace(/\s*\(\d+\)$/, '').trim();

/** `basic` is the `basic_information` object of a collection or wantlist item; throws when it has no id. */
export function toReleaseSummary(basic: unknown): ReleaseSummary {
	const b = asRecord(basic);
	if (typeof b.id !== 'number' || !Number.isInteger(b.id)) throw new TypeError('basic_information without a release id');
	const formats: Format[] = asArray(b.formats).map((f) => ({
		name: typeof f.name === 'string' ? f.name : '',
		descriptions: asStrings(f.descriptions)
	}));
	const first = formats[0];
	const artist = asArray(b.artists)
		.map((a) => (typeof a.name === 'string' ? stripDisambiguation(a.name) : ''))
		.filter(Boolean)
		.join(', ');
	const labelName = asArray(b.labels)[0]?.name;
	return {
		id: b.id,
		masterId: typeof b.master_id === 'number' && b.master_id > 0 ? b.master_id : null,
		title: typeof b.title === 'string' ? b.title : '',
		artist,
		year: typeof b.year === 'number' && b.year > 0 ? b.year : null,
		country: null,
		format: formatBucket(formats),
		formatText: first ? [first.name, ...(first.descriptions ?? [])].filter(Boolean).join(', ') : '',
		genres: asStrings(b.genres),
		styles: asStrings(b.styles),
		label: typeof labelName === 'string' && labelName ? labelName : null,
		thumb: typeof b.thumb === 'string' && b.thumb ? b.thumb : null
	};
}
