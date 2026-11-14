import { describe, expect, it } from 'vitest';
import { formatBucket, toReleaseSummary } from '../../src/lib/server/discogs/normalize';

describe('formatBucket', () => {
	it('maps the known formats', () => {
		expect(formatBucket([{ name: 'Vinyl', descriptions: ['LP', 'Album'] }])).toBe('LP');
		expect(formatBucket([{ name: 'Vinyl', descriptions: ['7"', '45 RPM'] }])).toBe('7"');
		expect(formatBucket([{ name: 'Vinyl', descriptions: ['10"'] }])).toBe('10"');
		expect(formatBucket([{ name: 'Vinyl', descriptions: ['12"', 'EP'] }])).toBe('12"');
		expect(formatBucket([{ name: 'CD' }])).toBe('CD');
		expect(formatBucket([{ name: 'Cassette' }])).toBe('Cassette');
	});

	it('falls back to Other and uses only the first format', () => {
		expect(formatBucket([])).toBe('Other');
		expect(formatBucket([{ name: 'Vinyl', descriptions: ['Album'] }])).toBe('Other');
		expect(formatBucket([{ name: 'File' }])).toBe('Other');
		expect(formatBucket([{ name: 'Box Set' }, { name: 'CD' }])).toBe('Other');
	});

	it('checks LP before the sizes', () => {
		expect(formatBucket([{ name: 'Vinyl', descriptions: ['12"', 'LP'] }])).toBe('LP');
	});
});

const basic = (over: Record<string, unknown> = {}) => ({
	id: 42,
	master_id: 7,
	title: 'Nevermind',
	year: 1991,
	thumb: 'https://i.discogs.com/x.jpg',
	formats: [{ name: 'Vinyl', qty: '1', descriptions: ['LP', 'Album'] }],
	labels: [{ name: 'DGC' }, { name: 'Sub Pop' }],
	artists: [{ name: 'Nirvana (2)' }],
	genres: ['Rock'],
	styles: ['Grunge'],
	...over
});

describe('toReleaseSummary', () => {
	it('maps a typical item', () => {
		expect(toReleaseSummary(basic())).toEqual({
			id: 42,
			masterId: 7,
			title: 'Nevermind',
			artist: 'Nirvana',
			year: 1991,
			country: null,
			format: 'LP',
			formatText: 'Vinyl, LP, Album',
			genres: ['Rock'],
			styles: ['Grunge'],
			label: 'DGC',
			thumb: 'https://i.discogs.com/x.jpg'
		});
	});

	it('turns year 0, master 0 and an empty or missing thumb into null', () => {
		expect(toReleaseSummary(basic({ year: 0, master_id: 0 }))).toMatchObject({ year: null, masterId: null });
		expect(toReleaseSummary(basic({ thumb: '' })).thumb).toBeNull();
		const { thumb: _t, ...noThumb } = basic();
		expect(toReleaseSummary(noThumb).thumb).toBeNull();
	});

	it('joins several artists and strips the numeric suffix of each', () => {
		const s = toReleaseSummary(basic({ artists: [{ name: 'Caetano Veloso' }, { name: 'Gal Costa (3)' }] }));
		expect(s.artist).toBe('Caetano Veloso, Gal Costa');
		expect(toReleaseSummary(basic({ artists: [{ name: 'Sade' }] })).artist).toBe('Sade');
	});

	it('tolerates missing lists and rejects an object without an id', () => {
		const s = toReleaseSummary({ id: 1, title: 'T' });
		expect(s).toMatchObject({ artist: '', label: null, format: 'Other', formatText: '', genres: [], styles: [] });
		expect(() => toReleaseSummary({ title: 'x' })).toThrow(TypeError);
		expect(() => toReleaseSummary(null)).toThrow(TypeError);
	});
});
