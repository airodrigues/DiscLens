/** Name of the language preference cookie. Never `PARAGLIDE_LOCALE`: Paraglide's own cookie is scoped to `/`. */
export const LOCALE_COOKIE = 'dl_locale';

const ONE_YEAR = 60 * 60 * 24 * 365;

/** The `Set-Cookie` / `document.cookie` string for the language preference, scoped to the app base path. */
export function localeCookieString(locale: string, basePath: string, secure: boolean): string {
	return `${LOCALE_COOKIE}=${locale}; Path=${basePath}; Max-Age=${ONE_YEAR}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
