import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { setCurrency } from '../../../../lib/server/db/users';
import { badRequest, guardedBody, noStore } from '../../../../lib/server/post-guard';
import { apiUser } from '../../../../lib/server/require-user';
import type { RequestHandler } from './$types';

// Step 6: the browser read /users/{name} from Discogs and reports the currency, a label on this account.
export const POST: RequestHandler = async ({ request, url, locals }) => {
	const guard = await guardedBody(request, url);
	if (guard instanceof Response) return guard;
	const user = apiUser(locals);
	if (user instanceof Response) return user;
	const b = guard.body as { user?: { curr_abbr?: unknown } } | null | undefined;
	if (typeof b !== 'object' || b === null) return badRequest();
	const abbr = b.user?.curr_abbr;
	// An odd or missing value is ignored (the current currency stays); forcing USD would wipe the valid prices of an
	// existing account on a hash hit or token swap. setCurrency clears prices in the same batch only when it changes.
	if (typeof abbr === 'string' && /^[A-Z]{3}$/.test(abbr) && abbr !== user.currency) await setCurrency(env.DB, user.id, abbr);
	return json({ ok: true }, noStore);
};
