import { describe, expect, it } from 'vitest';
import { cappedBody, guardedBody, readCapped, SMALL_MAX_BYTES } from '../../src/lib/server/post-guard';

const url = new URL('http://localhost:4173/disclens/api/x');
const chunked = (chunks: number, size: number, pulled: { n: number }) =>
	new Request(url, {
		method: 'POST',
		headers: { origin: url.origin },
		body: new ReadableStream<Uint8Array>({
			pull(c) {
				if (pulled.n >= chunks) return c.close();
				pulled.n++;
				c.enqueue(new TextEncoder().encode('x'.repeat(size)));
			}
		}),
		duplex: 'half'
	} as RequestInit);

describe('readCapped', () => {
	it('returns the text of a body within the limit, and "" for no body', async () => {
		expect(await readCapped(new Request(url, { method: 'POST', body: '{"a":1}' }), 100)).toBe('{"a":1}');
		expect(await readCapped(new Request(url, { method: 'POST' }), 100)).toBe('');
	});

	it('stops reading a chunked body at the limit', async () => {
		const pulled = { n: 0 };
		expect(await readCapped(chunked(50, 1024, pulled), 4096)).toBeNull();
		expect(pulled.n).toBeLessThan(50);
	});
});

describe('guardedBody and cappedBody', () => {
	it('guardedBody: 413 over 64 KB (also chunked), 403 for a foreign Origin, undefined for non-JSON', async () => {
		const big = await guardedBody(chunked(SMALL_MAX_BYTES / 1024 + 10, 1024, { n: 0 }), url);
		expect(big instanceof Response && big.status).toBe(413);
		const foreign = await guardedBody(new Request(url, { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' }), url);
		expect(foreign instanceof Response && foreign.status).toBe(403);
		expect(await guardedBody(new Request(url, { method: 'POST', headers: { origin: url.origin }, body: 'nope' }), url)).toEqual({ body: undefined });
		expect(await guardedBody(new Request(url, { method: 'POST', headers: { origin: url.origin }, body: '{"a":1}' }), url)).toEqual({ body: { a: 1 } });
	});

	it('cappedBody: 413 for a chunked body over the cap', async () => {
		const res = await cappedBody(chunked(30, 1024, { n: 0 }), url, 4096);
		expect(res instanceof Response && res.status).toBe(413);
	});
});
