/** Production origin used for every absolute URL in the head, so local and e2e output is deterministic. */
export const SITE_ORIGIN = 'https://toolcraftweb.com';

/** Absolute URL for a path that already carries the base path and locale prefix. */
export function absoluteUrl(path: string): string {
	return `${SITE_ORIGIN}${path}`;
}

/** Serialises JSON-LD so it can sit inside a script element (no early close, no HTML comment openers). */
export function jsonLd(value: unknown): string {
	return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}
