// Discogs Terms: Content may not be displayed once it is more than six hours older than what Discogs shows.
// Every freshness decision (client, server, cron Worker) uses this one module. Dependency-free on purpose.

/** Six hours in milliseconds. */
export const FRESH_MS = 6 * 60 * 60 * 1000;

/** True when `iso` is a valid timestamp strictly less than six hours before `now`. null, undefined and garbage are not fresh. */
export function isFresh(iso: string | null | undefined, now: number = Date.now()): boolean {
	if (!iso) return false;
	const t = Date.parse(iso);
	if (Number.isNaN(t)) return false;
	return now - t < FRESH_MS;
}
