import { resolve } from '$app/paths';
import { localizeHref, setLocale, type Locale } from '#lib/paraglide/runtime.js';
import { localeCookieString } from './locale-cookie';

/** The configured base path without trailing slash ('/disclens'). */
export function basePath(): string {
	return resolve('/').replace(/\/$/, '');
}

/** App-internal link (path starts with '/') carrying base path and active locale. */
export function href(path: string): string {
	return localizeHref(`${basePath()}${path === '/' ? '' : path}`).replace(/\/$/, '');
}

/** Remembers the language in the app's own cookie (path = base, Secure on https), then navigates to the other locale. */
export function switchLocale(locale: Locale): void {
	try {
		document.cookie = localeCookieString(locale, basePath(), window.location.protocol === 'https:');
	} catch {
		// document.cookie throws in sandboxed iframes; the URL still carries the language.
	}
	setLocale(locale);
}
