import { resolve } from '$app/paths';
import { localizeHref } from '#lib/paraglide/runtime.js';

/** The configured base path without trailing slash ('/disclens'). */
export function basePath(): string {
	return resolve('/').replace(/\/$/, '');
}

/** App-internal link (path starts with '/') carrying base path and active locale. */
export function href(path: string): string {
	return localizeHref(`${basePath()}${path === '/' ? '' : path}`).replace(/\/$/, '');
}
