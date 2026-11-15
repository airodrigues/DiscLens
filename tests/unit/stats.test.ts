import { describe, expect, it } from 'vitest';
import { byCountry, byDecade, byFormat, byGenre, percentLabels } from '../../src/lib/stats';
import type { ReleaseSummary } from '../../src/lib/types';

function release(overrides: Partial<ReleaseSummary> = {}): ReleaseSummary {
	return {
		id: 1,
		masterId: null,
		title: 'Title',
		artist: 'Artist',
		year: null,
		country: null,
		format: 'LP',
		formatText: 'LP',
		genres: [],
		styles: [],
		label: null,
		thumb: null,
		...overrides
	};
}

describe('byDecade', () => {
	it('buckets years chronologically, fills empty decades and counts 0/null as unknown', () => {
		const items = [1972, 1975, 1991, 0, null].map((year) => release({ year }));
		expect(byDecade(items)).toEqual({
			buckets: [
				{ label: '1970s', count: 2 },
				{ label: '1980s', count: 0 },
				{ label: '1990s', count: 1 }
			],
			unknown: 2
		});
	});

	it('returns an empty breakdown for empty input', () => {
		expect(byDecade([])).toEqual({ buckets: [], unknown: 0 });
	});
});

describe('byGenre', () => {
	it('counts each genre once per item and puts items without genres in unknown', () => {
		const items = [['Rock', 'Latin'], ['Rock'], []].map((genres) => release({ genres }));
		expect(byGenre(items)).toEqual({
			buckets: [
				{ label: 'Rock', count: 2 },
				{ label: 'Latin', count: 1 }
			],
			unknown: 1
		});
	});

	it('does not double-count a genre repeated within one item', () => {
		const items = [release({ genres: ['Rock', 'Rock'] })];
		expect(byGenre(items)).toEqual({ buckets: [{ label: 'Rock', count: 1 }], unknown: 0 });
	});

	it('breaks count ties alphabetically', () => {
		const items = [release({ genres: ['Jazz'] }), release({ genres: ['Blues'] })];
		expect(byGenre(items).buckets.map((b) => b.label)).toEqual(['Blues', 'Jazz']);
	});

	it('returns only the top N buckets', () => {
		const items = [release({ genres: ['Rock', 'Latin', 'Jazz'] }), release({ genres: ['Rock'] })];
		expect(byGenre(items, 2).buckets.map((b) => b.label)).toEqual(['Rock', 'Jazz']);
	});

	it('returns an empty breakdown for empty input', () => {
		expect(byGenre([])).toEqual({ buckets: [], unknown: 0 });
	});
});

describe('byCountry', () => {
	it('counts null and empty countries as unknown', () => {
		const items = ['UK', null, 'US', '', 'UK'].map((country) => release({ country }));
		expect(byCountry(items)).toEqual({
			buckets: [
				{ label: 'UK', count: 2 },
				{ label: 'US', count: 1 }
			],
			unknown: 2
		});
	});

	it('breaks count ties alphabetically', () => {
		const items = [release({ country: 'US' }), release({ country: 'Brazil' })];
		expect(byCountry(items).buckets.map((b) => b.label)).toEqual(['Brazil', 'US']);
	});

	it('returns the top 5 buckets by default', () => {
		const countries = ['A', 'B', 'C', 'D', 'E', 'F'];
		const items = countries.map((country) => release({ country }));
		expect(byCountry(items).buckets).toHaveLength(5);
	});

	it('returns an empty breakdown for empty input', () => {
		expect(byCountry([])).toEqual({ buckets: [], unknown: 0 });
	});
});

describe('byFormat', () => {
	it('returns buckets with share, sorted by count descending', () => {
		const items = ['LP', 'LP', 'CD', '7"'].map((format) =>
			release({ format: format as ReleaseSummary['format'] })
		);
		const result = byFormat(items);
		expect(result[0]).toEqual({ label: 'LP', count: 2, share: 0.5 });
		expect(result.map((b) => b.label)).toEqual(['LP', '7"', 'CD']);
		expect(result.reduce((sum, b) => sum + b.share, 0)).toBeCloseTo(1);
	});

	it('breaks count ties alphabetically', () => {
		const items = [release({ format: 'LP' }), release({ format: 'CD' })];
		expect(byFormat(items).map((b) => b.label)).toEqual(['CD', 'LP']);
	});

	it('returns an empty array for empty input', () => {
		expect(byFormat([])).toEqual([]);
	});
});

describe('empty input', () => {
	it('never returns NaN', () => {
		const shares = byFormat([]).map((b) => b.share);
		const counts = [
			...byDecade([]).buckets,
			...byGenre([]).buckets,
			...byCountry([]).buckets
		].map((b) => b.count);
		expect([...shares, ...counts].some((n) => Number.isNaN(n))).toBe(false);
	});
});

describe('sortByCount tie-break', () => {
	it('orders equal counts by plain code-unit comparison, whatever the runtime locale', () => {
		const items = ['b', 'Z', 'a', 'Á', 'z'].map((genre) => release({ genres: [genre] }));
		// Code-unit order: uppercase before lowercase, accented letters after ASCII. localeCompare would put "a" first.
		expect(byGenre(items).buckets.map((b) => b.label)).toEqual(['Z', 'a', 'b', 'z', 'Á']);
	});
});

describe('percentLabels', () => {
	const sum = (labels: string[]) => labels.reduce((n, l) => n + (l.startsWith('<') ? 0 : parseInt(l, 10)), 0);

	it('rounds so the shown percentages add up to 100 (largest remainder)', () => {
		expect(percentLabels([1 / 3, 1 / 3, 1 / 3])).toEqual(['34%', '33%', '33%']);
		expect(sum(percentLabels([0.125, 0.125, 0.125, 0.125, 0.5]))).toBe(100);
		expect(sum(percentLabels([0.505, 0.495]))).toBe(100);
	});

	it('never shows 0% for a non-zero share: "<1%" instead', () => {
		expect(percentLabels([0.998, 0.002])).toEqual(['100%', '<1%']);
		expect(percentLabels([0.9999, 0.0001])).toEqual(['100%', '<1%']);
	});

	it('shows 0% only for a share of exactly zero, and handles an empty list', () => {
		expect(percentLabels([1, 0])).toEqual(['100%', '0%']);
		expect(percentLabels([])).toEqual([]);
	});

	it('is whole numbers whatever the input', () => {
		for (const label of percentLabels([0.07, 0.19, 0.24, 0.5])) expect(label).toMatch(/^\d{1,3}%$/);
	});
});
