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

/**
 * Same front for a body that carries a raw Discogs answer: besides the Origin check, a body over `maxBytes` is 413
 * `{error:'too_large'}` (judged from the length header first, so nothing is read), and one that is not JSON is `undefined`.
 */
export async function cappedBody(request: Request, url: URL, maxBytes: number): Promise<{ body: unknown } | Response> {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const tooLarge = () => json({ error: 'too_large' }, { status: 413 });
	if (Number(request.headers.get('content-length')) > maxBytes) return tooLarge();
	const text = await request.text();
	if (new TextEncoder().encode(text).length > maxBytes) return tooLarge();
	try {
		return { body: JSON.parse(text) };
	} catch {
		return { body: undefined };
	}
}

/** Match posts carry at most a search page, or a release plus five versions: far below this. */
export const MATCH_MAX_BYTES = 1024 * 1024;
