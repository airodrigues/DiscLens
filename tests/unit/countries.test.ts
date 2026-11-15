import { describe, expect, it } from 'vitest';
import { DISCOGS_COUNTRIES, countryName, mapStep, placeCountries } from '../../src/lib/countries';
import mapIds from '../../src/lib/geo/map-ids.json';

describe('placeCountries', () => {
	it('folds East Germany into Germany and keeps other former countries off-map', () => {
		const r = placeCountries(
			[
				{ label: 'Germany', count: 3 },
				{ label: 'German Democratic Republic (GDR)', count: 2 },
				{ label: 'USSR', count: 1 }
			],
			new Set(['276'])
		);
		expect(r.onMap).toEqual([
			{ id: '276', a2: 'DE', count: 5, merged: [{ discogs: 'German Democratic Republic (GDR)', count: 2 }] }
		]);
		expect(r.offMap).toEqual([{ discogs: 'USSR', kind: 'former', count: 1 }]);
	});

	it('creates the Germany entry when only East Germany rows exist', () => {
		const r = placeCountries([{ label: 'German Democratic Republic (GDR)', count: 2 }], new Set(['276']));
		expect(r.onMap).toEqual([
			{ id: '276', a2: 'DE', count: 2, merged: [{ discogs: 'German Democratic Republic (GDR)', count: 2 }] }
		]);
		expect(r.offMap).toEqual([]);
	});

	it('sends East Germany off-map as former when Germany is not drawable', () => {
		const r = placeCountries([{ label: 'German Democratic Republic (GDR)', count: 2 }], new Set());
		expect(r.onMap).toEqual([]);
		expect(r.offMap).toEqual([{ discogs: 'German Democratic Republic (GDR)', kind: 'former', count: 2 }]);
	});

	it('splits on-map and off-map rows with the right kinds and order', () => {
		const r = placeCountries(
			[
				{ label: 'Brazil', count: 3 },
				{ label: 'Europe', count: 2 },
				{ label: 'USSR', count: 1 },
				{ label: 'Atlantis', count: 1 },
				{ label: 'Hong Kong', count: 4 }
			],
			new Set(['076'])
		);
		expect(r.onMap).toEqual([{ id: '076', a2: 'BR', count: 3 }]);
		expect(r.offMap).toEqual([
			{ discogs: 'Hong Kong', kind: 'other', count: 4 },
			{ discogs: 'Europe', kind: 'region', count: 2 },
			{ discogs: 'Atlantis', kind: 'other', count: 1 },
			{ discogs: 'USSR', kind: 'former', count: 1 }
		]);
	});

	it('sums two Discogs names for one ISO country', () => {
		expect(DISCOGS_COUNTRIES['US']).toEqual({ a2: 'US', num: '840' });
		expect(DISCOGS_COUNTRIES['USA']).toEqual({ a2: 'US', num: '840' });
		const r = placeCountries([{ label: 'US', count: 2 }, { label: 'USA', count: 1 }], new Set(['840']));
		expect(r.onMap).toEqual([{ id: '840', a2: 'US', count: 3 }]);
		expect(r.offMap).toEqual([]);
	});

	it('sends table countries without an outline off the map as other', () => {
		const r = placeCountries([{ label: 'Brazil', count: 3 }], new Set());
		expect(r.onMap).toEqual([]);
		expect(r.offMap).toEqual([{ discogs: 'Brazil', kind: 'other', count: 3 }]);
	});
});

describe('mapStep', () => {
	it('uses the documented boundaries', () => {
		const cases: Array<[number, number]> = [[0, 0], [1, 1], [5, 1], [6, 2], [20, 2], [21, 3], [60, 3], [61, 4], [200, 4], [201, 5]];
		for (const [n, step] of cases) expect(mapStep(n), String(n)).toBe(step);
	});
});

describe('countryName', () => {
	it('localizes and falls back to the code', () => {
		expect(countryName('BR', 'pt-BR')).toBe('Brasil');
		expect(countryName('GB', 'en')).toBe('United Kingdom');
		expect(countryName('ZZ', 'not a locale!!')).toBeTruthy();
	});
});

describe('table and map file', () => {
	it('has well-formed codes', () => {
		for (const [name, c] of Object.entries(DISCOGS_COUNTRIES)) {
			expect(c.num, name).toMatch(/^\d{3}$/);
			expect(c.a2, name).toMatch(/^[A-Z]{2}$/);
		}
	});
	it('map ids include the big ones and exclude Antarctica', () => {
		for (const id of ['076', '840', '826']) expect(mapIds).toContain(id);
		expect(mapIds).not.toContain('010');
	});
	it('every drawable table country is present in the table at least once per map id it claims', () => {
		const nums = new Set(Object.values(DISCOGS_COUNTRIES).map((c) => c.num));
		for (const id of ['076', '840', '826', '392', '276', '250']) expect(nums.has(id)).toBe(true);
	});
});
