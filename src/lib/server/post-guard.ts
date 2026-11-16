import { json } from '@sveltejs/kit';
import { isSameOrigin } from './origin';

/**
 * Common front of the JSON POST routes: another Origin is 403 `{error:'forbidden'}`; otherwise the parsed body
 * (`undefined` when it is not JSON, which each route then judges as a bad request).
 */
export async function guardedBody(request: Request, url: URL): Promise<{ body: unknown } | Response> {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	try {
		return { body: await request.json() };
	} catch {
		return { body: undefined };
	}
}

export const noStore = { headers: { 'cache-control': 'no-store' } };
export const badRequest = () => json({ error: 'bad_request' }, { status: 400, ...noStore });
