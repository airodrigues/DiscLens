import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { sequence, type Handle } from '@sveltejs/kit/hooks';
import { basePath } from '#lib/i18n.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { LOCALE_COOKIE } from '#lib/locale-cookie.js';
import { getUserById } from './lib/server/db/users';
import { readSession } from './lib/server/session';

// Real session first. Only without one, the dev-only fallback: honored only when DEV_USER_ID is set;
// the cookie dl_dev_user=<id> overrides it, 0 means logged out.
const authHandle: Handle = async ({ event, resolve }) => {
	event.locals.user = await readSession(env.DB, event.cookies);
	if (!event.locals.user && env.DEV_USER_ID) {
		const raw = event.cookies.get('dl_dev_user') ?? env.DEV_USER_ID;
		const id = Number(raw);
		if (Number.isInteger(id) && id > 0) event.locals.user = await getUserById(env.DB, id);
	}
	return resolve(event);
};

// First visit to the landing page: follow Accept-Language when no preference cookie exists.
const firstVisitHandle: Handle = ({ event, resolve }) => {
	if (
		event.request.method === 'GET' &&
		event.url.pathname.replace(/\/$/, '') === basePath() &&
		!event.cookies.get(LOCALE_COOKIE)
	) {
		const first = event.request.headers.get('accept-language')?.split(',')[0]?.trim().toLowerCase() ?? '';
		if (first.startsWith('en')) redirect(307, `${basePath()}/en`);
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
