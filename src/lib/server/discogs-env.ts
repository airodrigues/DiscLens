import { env } from 'cloudflare:workers';
import { isLocalHost } from './discogs/mock';

/**
 * The Worker's bindings as the Discogs code should see them for one request: the mock flag is honored only when the
 * request is addressed to localhost or 127.0.0.1 (and then ALLOW_MOCK is set for that code), so a DISCOGS_MOCK left in a
 * deployed environment can never replace Discogs.
 */
export function discogsEnv(url: URL) {
	const local = isLocalHost(url.hostname);
	return { ...env, DISCOGS_MOCK: local ? env.DISCOGS_MOCK : undefined, ALLOW_MOCK: local ? '1' : undefined };
}
