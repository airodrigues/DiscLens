// Aggregations over a user's collection done in SQL (GROUP BY, json_each), so a page never loads the whole collection
// just to count it. Relative imports only.
import type { CollectionValue } from '../../types';

/** `releases.genres` as a JSON array, or '[]' when the column holds anything else (never throws on malformed JSON). */
const GENRES = `CASE WHEN json_valid(r.genres) THEN CASE WHEN json_type(r.genres) = 'array' THEN r.genres ELSE '[]' END ELSE '[]' END`;
/** Floor decade of a year, valid for any integer and without SQLite's optional math functions. */
const DECADE = `(r.year - ((r.year % 10) + 10) % 10)`;
const KNOWN_YEAR = `r.year IS NOT NULL AND r.year <> 0`;
const OWNED = `FROM collection_items ci JOIN releases r ON r.id = ci.release_id WHERE ci.user_id = ?1`;

export interface CountRow {
	label: string;
	n: number;
}

/** Each statement counts one dimension; every result is bounded by the number of distinct values, not by the collection. */
function statements(db: D1Database, userId: number, topGenres: number, topCountries: number) {
	return {
		totals: db
			.prepare(
				`SELECT COUNT(*) AS total,
					COALESCE(SUM(CASE WHEN ${KNOWN_YEAR} THEN 0 ELSE 1 END), 0) AS unknown_year,
					COALESCE(SUM(CASE WHEN r.country IS NULL OR r.country = '' THEN 1 ELSE 0 END), 0) AS unknown_country,
					COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM json_each(${GENRES}) g WHERE g.type = 'text') THEN 0 ELSE 1 END), 0) AS unknown_genre
				 ${OWNED}`
			)
			.bind(userId),
		decades: db
			.prepare(`SELECT ${DECADE} AS decade, COUNT(*) AS n ${OWNED} AND ${KNOWN_YEAR} GROUP BY decade ORDER BY decade`)
			.bind(userId),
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
		genres: db
			.prepare(
				`SELECT value AS label, COUNT(*) AS n FROM (
					SELECT DISTINCT ci.instance_id AS item, g.value AS value
					FROM collection_items ci JOIN releases r ON r.id = ci.release_id, json_each(${GENRES}) g
					WHERE ci.user_id = ?1 AND g.type = 'text')
				 GROUP BY value ORDER BY n DESC, value LIMIT ?2`
			)
			.bind(userId, topGenres)
	};
}

export interface DashboardFacets {
	total: number;
	unknownYear: number;
	unknownCountry: number;
	unknownGenre: number;
	decades: Array<{ decade: number; n: number }>;
	formats: CountRow[];
	countries: CountRow[];
	genres: CountRow[];
	value: CollectionValue | null;
}

/** Everything the dashboard counts, plus the collection value, in one D1 round trip. */
export async function getDashboardFacets(
	db: D1Database,
	userId: number,
	top: { genres: number; countries: number } = { genres: 6, countries: 5 }
): Promise<DashboardFacets> {
	const s = statements(db, userId, top.genres, top.countries);
	const [totals, decades, formats, countries, genres, value] = await db.batch([
		s.totals,
		s.decades,
		s.formats,
		s.countries,
		s.genres,
		db.prepare('SELECT minimum, median, maximum FROM collection_value WHERE user_id = ?').bind(userId)
	]);
	const t = totals.results[0] as { total: number; unknown_year: number; unknown_country: number; unknown_genre: number };
	return {
		total: t.total,
		unknownYear: t.unknown_year,
		unknownCountry: t.unknown_country,
		unknownGenre: t.unknown_genre,
		decades: decades.results as unknown as Array<{ decade: number; n: number }>,
		formats: formats.results as unknown as CountRow[],
		countries: countries.results as unknown as CountRow[],
		genres: genres.results as unknown as CountRow[],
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
				`SELECT DISTINCT g.value AS label FROM collection_items ci JOIN releases r ON r.id = ci.release_id, json_each(${GENRES}) g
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
