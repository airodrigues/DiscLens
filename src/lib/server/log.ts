import { DiscogsError } from './discogs/client';

/**
 * One safe log line for an auth failure: fixed prefix, error class name and, for Discogs errors,
 * the HTTP status. Never the message, headers, tokens, cookies or query string.
 */
export function authFailureLine(stage: 'login' | 'callback', err: unknown): string {
	const name = err instanceof Error ? err.name.replace(/[^\w.]/g, '') : 'NonError';
	const status = err instanceof DiscogsError ? ` status=${err.status}` : '';
	return `[disclens:auth] ${stage} failed name=${name}${status}`;
}

/** One safe log line for a non-Discogs failure in a Garimpo endpoint: prefix, stage and error class name only. */
export function digFailureLine(stage: 'search' | 'release', err: unknown): string {
	const name = err instanceof Error ? err.name.replace(/[^\w.]/g, '') : 'NonError';
	return `[disclens:dig] ${stage} failed name=${name}`;
}
