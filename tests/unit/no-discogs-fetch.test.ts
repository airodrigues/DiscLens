import { describe, expect, it } from 'vitest';

// Every Discogs call leaves the user's browser: nothing the Worker runs may fetch api.discogs.com. The only server-side
// Discogs code is URL signing (sign.ts) and the local mock route. (Vite reads the files at build time; node:fs does not
// exist in the Workers test runtime.)
const sources = {
	...import.meta.glob('../../src/lib/server/**/*.ts', { query: '?raw', import: 'default', eager: true }),
	...import.meta.glob('../../src/hooks.server.ts', { query: '?raw', import: 'default', eager: true }),
	...import.meta.glob('../../src/routes/**/*.{ts,svelte}', { query: '?raw', import: 'default', eager: true }),
	...import.meta.glob(['../../workers/**/*.ts', '!**/.wrangler/**', '!**/node_modules/**'], { query: '?raw', import: 'default', eager: true })
} as Record<string, string>;

describe('no server-side Discogs calls', () => {
	it('no file under src/lib/server, src/routes or workers/ has fetch( together with api.discogs.com', () => {
		expect(Object.keys(sources).length).toBeGreaterThan(40);
		const offenders = Object.entries(sources)
			.filter(([, text]) => /\bfetch\(/.test(text) && text.includes('api.discogs.com'))
			.map(([file]) => file);
		expect(offenders).toEqual([]);
	});
	// Server code never needs fetch( at all (a signed URL passed to fetch would slip past the check above). Exceptions go here, named.
	const ALLOWED_FETCH: string[] = [];
	const serverFile = (f: string) => {
		const path = f.replace('../..', '');
		return path.startsWith('/src/lib/server/') || path.startsWith('/workers/') || /(\+server\.ts|\+page\.server\.ts|\+layout\.server\.ts)$/.test(path) || path === '/src/hooks.server.ts';
	};
	it('no server file (src/lib/server, +server/+page.server/+layout.server, hooks.server, workers/) calls fetch( at all', () => {
		const files = Object.keys(sources).filter(serverFile);
		expect(files.length).toBeGreaterThan(30);
		const offenders = Object.entries(sources)
			.filter(([f, text]) => serverFile(f) && !ALLOWED_FETCH.some((a) => f.endsWith(a)) && /fetch\(/.test(text))
			.map(([f]) => f);
		expect(offenders).toEqual([]);
	});
	it('the guard sees the signing module (it names api.discogs.com but never fetches)', () => {
		const sign = Object.entries(sources).find(([f]) => f.endsWith('/discogs/sign.ts'))?.[1] ?? '';
		expect(sign).toContain('api.discogs.com');
	});
});
