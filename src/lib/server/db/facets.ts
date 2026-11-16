// Aggregations over a user's collection done in SQL (GROUP BY, json_each), so a page never loads the whole collection
// just to count it. Relative imports only.
import type { CollectionValue } from '../../types';
import { monthStart } from '../../stats';

/** `releases.genres` as a JSON array, or '[]' when the column holds anything else (never throws on malformed JSON). */
export const GENRES = `CASE WHEN json_valid(r.genres) THEN CASE WHEN json_type(r.genres) = 'array' THEN r.genres ELSE '[]' END ELSE '[]' END`;
/** `releases.styles` as a JSON array, same guard as GENRES. */
export const STYLES = `CASE WHEN json_valid(r.styles) THEN CASE WHEN json_type(r.styles) = 'array' THEN r.styles ELSE '[]' END ELSE '[]' END`;
/** First genre of the item when it is text, else NULL (malformed, non-array or non-string first element). */
const PRIMARY = `CASE WHEN json_type(${GENRES}, '$[0]') = 'text' THEN json_extract(${GENRES}, '$[0]') END`;
/** Top genres by item count (a genre counts once per item even when the array repeats it). Binds ?1 user, ?2 limit. */
const GENRE_COUNTS = `SELECT value AS label, COUNT(*) AS n FROM (
						SELECT DISTINCT ci.instance_id AS item, g.value AS value
						FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id, json_each(${GENRES}) g
						WHERE ci.user_id = ?1 AND g.type = 'text')
					 GROUP BY value ORDER BY n DESC, value LIMIT ?2`;
/** Floor decade of a year, valid for any integer and without SQLite's optional math functions. */
const DECADE = `(r.year - ((r.year % 10) + 10) % 10)`;
const KNOWN_YEAR = `r.year IS NOT NULL AND r.year <> 0`;
const OWNED = `FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id WHERE ci.user_id = ?1`;

export interface CountRow {
	label: string;
	n: number;
}

/** Each statement counts one dimension; every result is bounded by the number of distinct values, not by the collection. */
function statements(db: D1Database, userId: number, topGenres: number, topCountries: number, monthsFrom: string, nowIso: string) {
	return {
		// pending_country: the worker would still look it up; a release in an active backoff is skipped (1 to 24 h), so it is not pending.
		totals: db
			.prepare(
				`SELECT COUNT(*) AS total,
					COALESCE(SUM(CASE WHEN ${KNOWN_YEAR} THEN 0 ELSE 1 END), 0) AS unknown_year,
					COALESCE(SUM(CASE WHEN r.country IS NULL OR r.country = '' THEN 1 ELSE 0 END), 0) AS unknown_country,
					COALESCE(SUM(CASE WHEN (r.country IS NULL OR r.country = '') AND r.enriched_at IS NULL
						AND NOT EXISTS (SELECT 1 FROM fetch_backoff b WHERE b.user_id = ?1 AND b.release_id = r.id AND b.retry_after > ?2) THEN 1 ELSE 0 END), 0) AS pending_country,
					COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM json_each(${GENRES}) g WHERE g.type = 'text') THEN 0 ELSE 1 END), 0) AS unknown_genre
				 ${OWNED}`
			)
			.bind(userId, nowIso),
		// Decade x primary genre; a primary genre outside the top ones becomes NULL ("Outros").
		decades: db
			.prepare(
				`WITH top AS (${GENRE_COUNTS})
				 SELECT decade, CASE WHEN p IN (SELECT label FROM top) THEN p END AS genre, COUNT(*) AS n FROM (
					SELECT ${DECADE} AS decade, ${PRIMARY} AS p ${OWNED} AND ${KNOWN_YEAR})
				 GROUP BY decade, genre ORDER BY decade`
			)
			.bind(userId, topGenres),
		formats: db
			.prepare(`SELECT r.format AS label, COUNT(*) AS n ${OWNED} GROUP BY r.format ORDER BY n DESC, label`)
			.bind(userId),
		countries: db
			.prepare(
				`SELECT r.country AS label, COUNT(*) AS n ${OWNED} AND r.country IS NOT NULL AND r.country <> ''
				 GROUP BY r.country ORDER BY n DESC, label LIMIT ?2`
			)
			.bind(userId, topCountries),
		// A genre counts once per item even when the array repeats it.
		genres: db.prepare(GENRE_COUNTS).bind(userId, topGenres),
		// A style counts once per item; its genre is the primary genre most common among the items with that style.
		styles: db
			.prepare(
				`WITH s AS (
					SELECT DISTINCT ci.instance_id AS item, j.value AS style, ${PRIMARY} AS p
					FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id, json_each(${STYLES}) j
					WHERE ci.user_id = ?1 AND j.type = 'text'),
				 g AS (SELECT style, p, COUNT(*) AS n FROM s GROUP BY style, p),
				 ranked AS (
					SELECT style, p, ROW_NUMBER() OVER (PARTITION BY style ORDER BY n DESC, p IS NULL, p) AS rn,
						SUM(n) OVER (PARTITION BY style) AS total
					FROM g)
				 SELECT style AS label, p AS genre, total AS n FROM ranked WHERE rn = 1 ORDER BY total DESC, style LIMIT 10`
			)
			.bind(userId),
		months: db
			.prepare(`SELECT substr(ci.date_added, 1, 7) AS month, COUNT(*) AS n ${OWNED} AND ci.date_added >= ?2 GROUP BY month ORDER BY month`)
			.bind(userId, monthsFrom),
		artists: db
			.prepare(`SELECT r.artist AS label, COUNT(*) AS n ${OWNED} AND r.artist <> '' GROUP BY r.artist ORDER BY n DESC, label LIMIT 6`)
			.bind(userId),
		labels: db
			.prepare(
				`SELECT r.label AS label, COUNT(*) AS n ${OWNED} AND r.label IS NOT NULL AND r.label <> '' GROUP BY r.label ORDER BY n DESC, label LIMIT 6`
			)
			.bind(userId)
	};
}

export interface DashboardFacets {
	total: number;
	unknownYear: number;
	unknownCountry: number;
	/** Instances whose release the background worker has not looked at yet (no country, never enriched, not in a backoff). */
	pendingCountry: number;
	unknownGenre: number;
	/** Decade x primary genre (genre NULL = outside the top genres, or none). */
	decadeGenres: Array<{ decade: number; genre: string | null; n: number }>;
	formats: CountRow[];
	countries: CountRow[];
	genres: CountRow[];
	styles: Array<{ label: string; n: number; genre: string | null }>;
	months: Array<{ month: string; n: number }>;
	artists: CountRow[];
	labels: CountRow[];
	value: CollectionValue | null;
}

/** Everything the dashboard counts, plus the collection value, in one D1 round trip. */
export async function getDashboardFacets(
	db: D1Database,
	userId: number,
	today: string,
	top: { genres: number; countries: number } = { genres: 6, countries: 250 },
	now: Date = new Date()
): Promise<DashboardFacets> {
	const s = statements(db, userId, top.genres, top.countries, monthStart(today, 23), now.toISOString());
	const [totals, decades, formats, countries, genres, styles, months, artists, labels, value] = await db.batch([
		s.totals,
		s.decades,
		s.formats,
		s.countries,
		s.genres,
		s.styles,
		s.months,
		s.artists,
		s.labels,
		db.prepare('SELECT minimum, median, maximum, fetched_at AS fetchedAt FROM collection_value WHERE user_id = ?').bind(userId)
	]);
	const t = totals.results[0] as { total: number; unknown_year: number; unknown_country: number; pending_country: number; unknown_genre: number };
	return {
		total: t.total,
		unknownYear: t.unknown_year,
		unknownCountry: t.unknown_country,
		pendingCountry: t.pending_country,
		unknownGenre: t.unknown_genre,
		decadeGenres: decades.results as unknown as DashboardFacets['decadeGenres'],
		formats: formats.results as unknown as CountRow[],
		countries: countries.results as unknown as CountRow[],
		genres: genres.results as unknown as CountRow[],
		styles: styles.results as unknown as DashboardFacets['styles'],
		months: months.results as unknown as DashboardFacets['months'],
		artists: artists.results as unknown as CountRow[],
		labels: labels.results as unknown as CountRow[],
		value: (value.results[0] as unknown as CollectionValue | undefined) ?? null
	};
}

/** The statements behind the collection page's filter menus: distinct formats, decades and genres, and the user's total. */
export function filterOptionStatements(db: D1Database, userId: number): D1PreparedStatement[] {
	return [
		db.prepare('SELECT COUNT(*) AS n FROM collection_items WHERE user_id = ?').bind(userId),
		db.prepare(`SELECT DISTINCT r.format AS label ${OWNED}`).bind(userId),
		db.prepare(`SELECT DISTINCT ${DECADE} AS decade ${OWNED} AND ${KNOWN_YEAR} ORDER BY decade`).bind(userId),
		db
			.prepare(
				`SELECT DISTINCT g.value AS label FROM collection_items ci JOIN releases r ON r.user_id = ci.user_id AND r.id = ci.release_id, json_each(${GENRES}) g
				 WHERE ci.user_id = ?1 AND g.type = 'text'`
			)
			.bind(userId)
	];
}

export interface FilterOptions {
	total: number;
	formats: string[];
	decades: number[];
	genres: string[];
}

/** Reads the results of filterOptionStatements, in the same order. */
export function toFilterOptions(results: Array<{ results: unknown[] }>): FilterOptions {
	const [total, formats, decades, genres] = results;
	return {
		total: (total.results[0] as { n: number }).n,
		formats: (formats.results as Array<{ label: string }>).map((r) => r.label),
		decades: (decades.results as Array<{ decade: number }>).map((r) => r.decade),
		genres: (genres.results as Array<{ label: string }>).map((r) => r.label)
	};
}
