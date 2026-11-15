import { json, redirect } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import type { User } from '#lib/types.js';

/**
 * The signed-in user of an `(app)` page load. SvelteKit runs page loads in parallel with the `(app)` layout's guard,
 * so a signed-out request reaches them too: it must leave with the same redirect the guard sends, never a TypeError.
 */
export function requireUser(locals: App.Locals): User {
	if (!locals.user) redirect(303, href('/'));
	return locals.user;
}

/** The signed-in user of an API route, or the 401 JSON answer to return as is (`if (user instanceof Response) return user`). */
export function apiUser(locals: App.Locals): User | Response {
	return locals.user ?? json({ error: 'unauthorized' }, { status: 401 });
}
