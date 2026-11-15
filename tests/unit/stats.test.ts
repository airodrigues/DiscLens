import { describe, expect, it } from 'vitest';
import { decadeBreakdown, decadeStacks, formatShares, genreSlot, monthSeries, percentLabels, topBreakdown } from '../../src/lib/stats';

describe('dashboard v2 helpers', () => {
	it('monthSeries gives 24 zero months from 2024-12 to 2026-11', () => {
		const s = monthSeries([], '2026-11-15');
		expect(s).toHaveLength(24);
		expect(s[0]).toEqual({ month: '2024-12', count: 0 });
		expect(s.at(-1)).toEqual({ month: '2026-11', count: 0 });
		expect(s.every((m) => m.count === 0)).toBe(true);
	});
	it('genreSlot is the 1-based rank, or 0 for none and for genres outside the top', () => {
		expect(genreSlot('Jazz', ['Rock', 'Jazz'])).toBe(2);
		expect(genreSlot(null, ['Rock', 'Jazz'])).toBe(0);
		expect(genreSlot('Pop', ['Rock', 'Jazz'])).toBe(0);
	});
	it('decadeStacks fills a missing middle decade and orders segments by slot, Outros last', () => {
		const out = decadeStacks(
			[
				{ decade: 1970, genre: null, n: 1 },
				{ decade: 1970, genre: 'Jazz', n: 2 },
				{ decade: 1990, genre: 'Rock', n: 4 }
			],
			['Rock', 'Jazz']
		);
		expect(out.map((d) => d.label)).toEqual(['1970s', '1980s', '1990s']);
		expect(out[0]).toEqual({
			label: '1970s',
			count: 3,
			segments: [
				{ label: 'Jazz', slot: 2, count: 2 },
				{ label: null, slot: 0, count: 1 }
			]
		});
		expect(out[1]).toEqual({ label: '1980s', count: 0, segments: [] });
	});
});

// The counting is SQL (src/lib/server/db/facets.ts), checked against the old JS aggregation on the seed data in
// tests/unit/f2-dashboard.test.ts. These cover the shaping that stays in JS.

describe('decadeBreakdown', () => {
	it('lists decades chronologically, fills empty ones and keeps the unknown count', () => {
		expect(
			decadeBreakdown(
				[
					{ decade: 1970, n: 2 },
					{ decade: 1990, n: 1 }
				],
				2
			)
		).toEqual({
			buckets: [
				{ label: '1970s', count: 2 },
				{ label: '1980s', count: 0 },
				{ label: '1990s', count: 1 }
			],
			unknown: 2
		});
	});

	it('returns an empty breakdown without rows, keeping unknown', () => {
		expect(decadeBreakdown([], 0)).toEqual({ buckets: [], unknown: 0 });
		expect(decadeBreakdown([], 3)).toEqual({ buckets: [], unknown: 3 });
	});
});

describe('topBreakdown', () => {
	it('maps counted rows to buckets in the given order', () => {
		expect(
			topBreakdown(
				[
					{ label: 'Rock', n: 2 },
					{ label: 'Latin', n: 1 }
				],
				1
			)
		).toEqual({
			buckets: [
				{ label: 'Rock', count: 2 },
				{ label: 'Latin', count: 1 }
			],
			unknown: 1
		});
		expect(topBreakdown([], 0)).toEqual({ buckets: [], unknown: 0 });
	});
});

describe('formatShares', () => {
	it('adds the share of the total to each row, in the given order', () => {
		const result = formatShares(
			[
				{ label: 'LP', n: 2 },
				{ label: '7"', n: 1 },
				{ label: 'CD', n: 1 }
			],
			4
		);
		expect(result[0]).toEqual({ label: 'LP', count: 2, share: 0.5 });
		expect(result.reduce((sum, b) => sum + b.share, 0)).toBeCloseTo(1);
	});

	it('returns an empty array, never NaN, for an empty collection', () => {
		expect(formatShares([], 0)).toEqual([]);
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
