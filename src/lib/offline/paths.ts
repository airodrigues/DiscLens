// Which paths are app screens, as seen by the service worker. Pure: the worker passes its base path in.
const SCREENS = 'dashboard|collection|wantlist|deals|dig|settings';

/** '/disclens/dig', '/disclens/en/settings/', ... (the screens behind the login). */
export function isAppScreenPath(pathname: string, base: string): boolean {
	return new RegExp(`^${base}(/en)?/(${SCREENS})/?$`).test(pathname);
}

/** The Garimpo screen, the only page the worker stores. */
export function isDigPath(pathname: string, base: string): boolean {
	return new RegExp(`^${base}(/en)?/dig/?$`).test(pathname);
}

/**
 * An app screen that ends up (after redirects) somewhere that is not an app screen means the session is gone.
 * A redirect from '/dig/' to '/dig' ends on an app screen and does not count.
 */
export function redirectEndsSession(finalPathname: string, base: string): boolean {
	return !isAppScreenPath(finalPathname, base);
}
