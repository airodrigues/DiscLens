import { describe, expect, it } from 'vitest';
import { parseSearchParams, splitArtistTitle, toSearchSummary, toVersionSummary } from '../../src/lib/server/discogs/search';

describe('splitArtistTitle', () => {
	it('splits on the first " - "', () => {
		expect(splitArtistTitle('Milton Nascimento - Clube da Esquina')).toEqual({ artist: 'Milton Nascimento', title: 'Clube da Esquina' });
	});
	it('keeps later " - " inside the title', () => {
		expect(splitArtistTitle('Artist - Title - Live At Somewhere')).toEqual({ artist: 'Artist', title: 'Title - Live At Somewhere' });
	});
	it('has an empty artist when there is no separator', () => {
		expect(splitArtistTitle('Just A Title')).toEqual({ artist: '', title: 'Just A Title' });
	});
});

describe('toSearchSummary', () => {
	it('maps a full result', () => {
		const r = toSearchSummary({
			id: 5, title: 'Nirvana (2) - Nevermind', year: '1991', country: 'US', master_id: 13814,
			thumb: 'https://i.discogs.com/x.jpg', format: ['Vinyl', 'LP', 'Album'], genre: ['Rock'], style: ['Grunge'], label: ['DGC', 'Sub']
		});
		expect(r).toMatchObject({
			id: 5, masterId: 13814, title: 'Nevermind', artist: 'Nirvana', year: 1991, country: 'US',
			format: 'LP', formatText: 'Vinyl, LP, Album', genres: ['Rock'], styles: ['Grunge'], label: 'DGC', thumb: 'https://i.discogs.com/x.jpg'
		});
	});
	it('maps master_id 0 to null and a missing year to null', () => {
		const r = toSearchSummary({ id: 6, title: 'A - B', master_id: 0, format: ['CD', 'Album'] });
		expect(r).toMatchObject({ masterId: null, year: null, format: 'CD', country: null, thumb: null, label: null });
	});
	it('prefers structured formats when present', () => {
		const r = toSearchSummary({ id: 7, title: 'A - B', formats: [{ name: 'Vinyl', descriptions: ['7"', 'Single'] }], format: ['CD'] });
		expect(r?.format).toBe('7"');
	});
	it('returns null for a result without a numeric id', () => {
		expect(toSearchSummary({ title: 'A - B' })).toBeNull();
	});
	it('maps an empty thumb to null', () => {
		expect(toSearchSummary({ id: 8, title: 'A - B', thumb: '' })?.thumb).toBeNull();
	});
});

describe('toVersionSummary', () => {
	it('takes the artist from the release and parses the format string', () => {
		const v = toVersionSummary({ id: 9, title: 'Nevermind', released: '1992', country: 'UK', thumb: '', format: 'CD, Album', label: 'Geffen' }, 'Nirvana', 321);
		expect(v).toMatchObject({ id: 9, masterId: 321, artist: 'Nirvana', year: 1992, country: 'UK', format: 'CD', label: 'Geffen', thumb: null });
	});
});

describe('parseSearchParams', () => {
	const p = (s: string) => parseSearchParams(new URLSearchParams(s));
	it('accepts a trimmed query of 2 to 100 chars', () => {
		expect(p('q=%20%20ab%20')).toEqual({ q: 'ab' });
		expect(p(`q=${'x'.repeat(100)}`)).toEqual({ q: 'x'.repeat(100) });
	});
	it('rejects a short, long or missing query', () => {
		expect(p('q=a')).toBeNull();
		expect(p('q=%20a%20')).toBeNull();
		expect(p(`q=${'x'.repeat(101)}`)).toBeNull();
		expect(p('')).toBeNull();
	});
	it('accepts digit-only barcodes of 8 to 14 digits', () => {
		expect(p('barcode=12345678')).toEqual({ barcode: '12345678' });
		expect(p('barcode=12345678901234')).toEqual({ barcode: '12345678901234' });
	});
	it('rejects bad barcodes', () => {
		expect(p('barcode=1234567')).toBeNull();
		expect(p('barcode=123456789012345')).toBeNull();
		expect(p('barcode=1234abcd5678')).toBeNull();
	});
});
