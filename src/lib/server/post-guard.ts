import { json } from '@sveltejs/kit';
import { isSameOrigin } from './origin';

/**
 * Reads a request body as text, giving up as soon as it passes `maxBytes`: the length header is judged first, and a body
 * without one (chunked) is read through a stream that is cancelled at the limit, so an oversized body is never buffered whole.
 * Returns null when over the limit.
 */
export async function readCapped(request: Request, maxBytes: number): Promise<string | null> {
	const declared = request.headers.get('content-length');
	if (declared !== null && Number(declared) > maxBytes) return null;
	if (!request.body) return '';
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > maxBytes) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		all.set(c, at);
		at += c.byteLength;
	}
	return new TextDecoder().decode(all);
}

const tooLarge = () => json({ error: 'too_large' }, { status: 413 });
const parsed = (text: string): { body: unknown } => {
	try {
		return { body: JSON.parse(text) };
	} catch {
		return { body: undefined };
	}
};

/** The small JSON bodies of the auth routes are far below this. */
export const SMALL_MAX_BYTES = 64 * 1024;

/**
 * Common front of the JSON POST routes: another Origin is 403 `{error:'forbidden'}`, a body over 64 KB is 413 `{error:'too_large'}`;
 * otherwise the parsed body (`undefined` when it is not JSON, which each route then judges as a bad request).
 */
export async function guardedBody(request: Request, url: URL): Promise<{ body: unknown } | Response> {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const text = await readCapped(request, SMALL_MAX_BYTES);
	return text === null ? tooLarge() : parsed(text);
}

export const noStore = { headers: { 'cache-control': 'no-store' } };
export const badRequest = () => json({ error: 'bad_request' }, { status: 400, ...noStore });

/**
 * Same front for a body that carries a raw Discogs answer: besides the Origin check, a body over `maxBytes` is 413
 * `{error:'too_large'}` (judged from the length header first, so nothing is read), and one that is not JSON is `undefined`.
 */
export async function cappedBody(request: Request, url: URL, maxBytes: number): Promise<{ body: unknown } | Response> {
	if (!isSameOrigin(request, url)) return json({ error: 'forbidden' }, { status: 403 });
	const text = await readCapped(request, maxBytes);
	return text === null ? tooLarge() : parsed(text);
}

/** Match posts carry at most a search page, or a release plus five versions: far below this. */
export const MATCH_MAX_BYTES = 1024 * 1024;
