import { describe, expect, it } from 'vitest';
import { cleanTracksText, tracksText, TRACKS_MAX } from '../../src/lib/tracks';

describe('tracksText', () => {
	it('normalizes tracks, skips headings, expands index sub_tracks', () => {
		expect(
			tracksText([
				{ type_: 'track', title: 'Águas de  Março' },
				{ type_: 'heading', title: 'Side B' },
				{ type_: 'index', title: 'Suite', sub_tracks: [{ type_: 'track', title: 'Part I' }] }
			])
		).toBe('aguas de marco\npart i');
	});
	it('counts entries without type_, skips empty or non-string titles', () => {
		expect(tracksText([{ title: 'One' }, { title: '  ' }, { title: 5 }, null, 'x'])).toBe('one');
	});
	it('is empty for missing, empty or headings-only input', () => {
		expect(tracksText(undefined)).toBe('');
		expect(tracksText([])).toBe('');
		expect(tracksText([{ type_: 'heading', title: 'A' }])).toBe('');
	});
	it('cuts at the cap and never ends with a newline', () => {
		const list = Array.from({ length: 2000 }, (_, i) => ({ type_: 'track', title: `track ${i}` }));
		const out = tracksText(list);
		expect(out.length).toBeLessThanOrEqual(TRACKS_MAX);
		expect(out.endsWith('\n')).toBe(false);
		const exact = tracksText([{ title: 'a'.repeat(7999) }, { title: 'b' }, { title: 'c' }]);
		expect(exact.endsWith('\n')).toBe(false);
	});
});

describe('cleanTracksText', () => {
	it('re-normalizes lines and drops empty ones', () => {
		expect(cleanTracksText('Águas De Março\n\nX')).toBe('aguas de marco\nx');
	});
	it('returns null for non-strings', () => {
		expect(cleanTracksText(5)).toBeNull();
		expect(cleanTracksText({})).toBeNull();
		expect(cleanTracksText(null)).toBeNull();
	});
	it('caps long input', () => {
		expect(cleanTracksText('a'.repeat(20_000))!.length).toBeLessThanOrEqual(TRACKS_MAX);
	});
});
