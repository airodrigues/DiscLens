import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { sequence, type Handle } from '@sveltejs/kit/hooks';
import { basePath } from '#lib/i18n.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { LOCALE_COOKIE } from '#lib/locale-cookie.js';
import { getUserById } from './lib/server/db/users';
import { devUserId } from './lib/server/dev-user';
import { readSession } from './lib/server/session';

// Real session first. Only without one, the dev-only fallback (see devUserId): needs DEV_USER_ID and a localhost host.
const authHandle: Handle = async ({ event, resolve }) => {
	event.locals.user = await readSession(env.DB, event.cookies);
	if (!event.locals.user) {
		const id = devUserId(env, event.cookies, event.url);
		if (id !== null) event.locals.user = await getUserById(env.DB, id);
	}
	return resolve(event);
};

// First visit to the landing page: follow Accept-Language when no preference cookie exists. Only real browser
// navigations are redirected (crawlers and link-preview bots send no Sec-Fetch headers and must reach the pt canonical).
const firstVisitHandle: Handle = async ({ event, resolve }) => {
	if (
		event.request.method === 'GET' &&
		event.url.pathname.replace(/\/$/, '') === basePath() &&
		!event.cookies.get(LOCALE_COOKIE)
	) {
		const h = event.request.headers;
		const navigation = h.get('sec-fetch-mode') === 'navigate' && h.get('sec-fetch-dest') === 'document';
		const first = h.get('accept-language')?.split(',')[0]?.trim().toLowerCase() ?? '';
		if (navigation && first.startsWith('en')) {
			event.setHeaders({ vary: 'Accept-Language' });
			redirect(307, `${basePath()}/en`);
		}
		// The answer depends on Accept-Language, so caches must key on it.
		const response = await resolve(event);
		response.headers.append('vary', 'Accept-Language');
		return response;
	}
	return resolve(event);
};

const paraglideHandle: Handle = ({ event, resolve }) =>
	paraglideMiddleware(event.request, ({ request: localizedRequest, locale }) =>
		resolve(
			{ ...event, request: localizedRequest },
			{
				transformPageChunk: ({ html }) =>
					html.replace('%lang%', locale === 'pt' ? 'pt-BR' : locale)
			}
		)
	);

export const handle = sequence(firstVisitHandle, authHandle, paraglideHandle);
