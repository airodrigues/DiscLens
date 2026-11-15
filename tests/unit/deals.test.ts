import { describe, expect, it } from 'vitest';
import {
	dealsView,
	evaluateDeal as evaluateInputs,
	hasEnoughHistory as enoughFromInputs,
	rankDeals,
	shiftDay,
	sortWantsByPrice
} from '../../src/lib/deals';
import type { DealInputs, PricePoint, WantItem } from '../../src/lib/types';

const TODAY = '2026-06-30';

/**
 * The rule now takes the numbers a SQL aggregate computes (DealInputs). These helpers derive them from a list of daily
 * points, so the cases below keep describing histories; tests/unit/f2-deals.test.ts proves the SQL gives the same.
 */
function summarize(history: PricePoint[], today: string): DealInputs {
	const current = history.find((p) => p.day === today);
	const earlier = history.filter((p) => p.day < today);
	const windowStart = shiftDay(today, -30);
	const recent = earlier.filter((p) => p.day >= windowStart && p.lowestPrice !== null).map((p) => p.lowestPrice as number);
	const priced = earlier.filter((p) => p.lowestPrice !== null).map((p) => p.lowestPrice as number);
	const previous = earlier.reduce<PricePoint | null>((l, p) => (l === null || p.day > l.day ? p : l), null);
	return {
		points: history.length,
		todayPrice: current?.lowestPrice ?? null,
		todayCopies: current ? current.numForSale : null,
		previousCopies: previous ? previous.numForSale : null,
		recentCount: recent.length,
		recentSum: recent.reduce((a, v) => a + v, 0),
		earlierCount: priced.length,
		earlierMin: priced.length ? Math.min(...priced) : null
	};
}
const evaluateDeal = (history: PricePoint[], today: string) => evaluateInputs(summarize(history, today));
const hasEnoughHistory = (histories: Map<number, PricePoint[]>) =>
	enoughFromInputs([...histories.values()].map((h) => ({ inputs: summarize(h, TODAY) })));
function findDeals(wants: WantItem[], histories: Map<number, PricePoint[]>, today: string) {
	const candidates = wants.flatMap((w) => {
		const h = histories.get(w.id);
		return h ? [{ id: w.id, title: w.title, inputs: summarize(h, today) }] : [];
	});
	return rankDeals(candidates).map((d) => ({ want: wants.find((w) => w.id === d.id)!, reason: d.reason, dropPct: d.dropPct }));
}

function dayOffset(offset: number): string {
	const d = new Date(`${TODAY}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + offset);
	return d.toISOString().slice(0, 10);
}

/** `count` consecutive earlier days (yesterday backwards) at `price`. */
function earlier(count: number, price: number | null, numForSale = 5, startAgo = 1): PricePoint[] {
	return Array.from({ length: count }, (_, i) => ({
		day: dayOffset(-(startAgo + i)),
		lowestPrice: price,
		numForSale
	}));
}

function todayPoint(price: number | null, numForSale = 5): PricePoint {
	return { day: TODAY, lowestPrice: price, numForSale };
}

function want(id: number, title: string): WantItem {
	return {
		id,
		masterId: null,
		title,
		artist: 'A',
		year: null,
		country: null,
		format: 'LP',
		formatText: 'LP',
		genres: [],
		styles: [],
		label: null,
		thumb: null,
		dateAdded: '2026-01-01',
		lowestPrice: 10,
		numForSale: 1,
		priceCheckedAt: '2026-01-01T00:00:00.000Z'
	};
}

describe('evaluateDeal', () => {
	it('flags a drop of 10% against 10 days at 100', () => {
		expect(evaluateDeal([...earlier(10, 100), todayPoint(90)], TODAY)).toEqual({
			reason: 'drop',
			dropPct: 10
		});
	});

	it('does not flag a drop at 91 but flags the lowest price', () => {
		expect(evaluateDeal([...earlier(10, 100), todayPoint(91)], TODAY)).toEqual({
			reason: 'lowest',
			dropPct: null
		});
	});

	it('returns null with only 6 days of history', () => {
		expect(evaluateDeal([...earlier(6, 100), todayPoint(50)], TODAY)).toBeNull();
	});

	it('flags back in stock when the last earlier snapshot had no copies', () => {
		const history = [
			...earlier(1, null, 0),
			todayPoint(200, 3)
		];
		expect(evaluateDeal(history, TODAY)).toEqual({ reason: 'back', dropPct: null });
	});

	it('returns null for empty history', () => {
		expect(evaluateDeal([], TODAY)).toBeNull();
	});

	it('returns null when there is no point for today', () => {
		expect(evaluateDeal(earlier(10, 100), TODAY)).toBeNull();
	});

	it('returns null when today has no price', () => {
		expect(evaluateDeal([...earlier(10, 100), todayPoint(null, 0)], TODAY)).toBeNull();
	});

	it('rounds dropPct', () => {
		// average 100, today 82.4 -> 17.6% -> 18
		expect(evaluateDeal([...earlier(10, 100), todayPoint(82.4)], TODAY)).toEqual({
			reason: 'drop',
			dropPct: 18
		});
	});

	it('ignores points older than 30 days for the drop average', () => {
		// 7 recent days at 100 plus many old days at 1000 must not drag the average up
		const history = [...earlier(7, 100), ...earlier(10, 1000, 5, 40), todayPoint(95)];
		expect(evaluateDeal(history, TODAY)).toEqual({ reason: 'lowest', dropPct: null });
	});

	it('counts the day exactly 30 days ago but not 31', () => {
		const inside = [...earlier(6, 100), { day: dayOffset(-30), lowestPrice: 100, numForSale: 5 }];
		expect(evaluateDeal([...inside, todayPoint(80)], TODAY)?.reason).toBe('drop');
		const outside = [...earlier(6, 100), { day: dayOffset(-31), lowestPrice: 100, numForSale: 5 }];
		// 7 earlier points exist, so still the lowest price, but not a drop
		expect(evaluateDeal([...outside, todayPoint(80)], TODAY)).toEqual({
			reason: 'lowest',
			dropPct: null
		});
	});

	it('ignores null prices when counting drop days', () => {
		const history = [...earlier(6, 100), ...earlier(4, null, 0, 7), todayPoint(50)];
		expect(evaluateDeal(history, TODAY)).toBeNull();
	});

	it('prefers drop over back and back over lowest', () => {
		const dropAndBack = [...earlier(1, null, 0), ...earlier(9, 100, 5, 2), todayPoint(50, 2)];
		expect(evaluateDeal(dropAndBack, TODAY)?.reason).toBe('drop');
		const backAndLowest = [...earlier(1, 390, 0), ...earlier(7, 400, 5, 2), todayPoint(385, 2)];
		expect(evaluateDeal(backAndLowest, TODAY)?.reason).toBe('back');
	});

	it('uses the most recent earlier snapshot for back, even outside 30 days', () => {
		const history = [{ day: dayOffset(-45), lowestPrice: null, numForSale: 0 }, todayPoint(100, 2)];
		expect(evaluateDeal(history, TODAY)).toEqual({ reason: 'back', dropPct: null });
	});

	it('does not flag back when the earlier snapshot had copies', () => {
		expect(evaluateDeal([...earlier(1, 100, 4), todayPoint(100, 2)], TODAY)).toBeNull();
	});

	it('requires a strictly lower price than every earlier one for lowest', () => {
		const history = [...earlier(7, 100), { day: dayOffset(-8), lowestPrice: 95, numForSale: 5 }];
		expect(evaluateDeal([...history, todayPoint(95)], TODAY)).toBeNull();
	});

	it('gives the same result for unsorted input', () => {
		const sorted = [...earlier(10, 100), todayPoint(90)];
		const shuffled = [sorted[3], sorted[10], sorted[0], sorted[7], sorted[1], sorted[9], sorted[2], sorted[5], sorted[8], sorted[4], sorted[6]];
		expect(evaluateDeal(shuffled, TODAY)).toEqual(evaluateDeal(sorted, TODAY));
		const backSorted = [...earlier(1, null, 0, 2), ...earlier(1, 100, 0, 1), todayPoint(100, 2)];
		expect(evaluateDeal([...backSorted].reverse(), TODAY)).toEqual(evaluateDeal(backSorted, TODAY));
	});
});

describe('findDeals', () => {
	it('orders drops by size, then back, then lowest, ties by title, skipping unknown wants', () => {
		const wants = [
			want(1, 'Zeta lowest'),
			want(2, 'Beta back'),
			want(3, 'Small drop'),
			want(4, 'Big drop'),
			want(5, 'Alpha lowest'),
			want(6, 'No history'),
			want(7, 'Alpha back'),
			want(8, 'Tie drop A'),
			want(9, 'Tie drop B'),
			want(10, 'Nothing')
		];
		const drop = (today: number) => [...earlier(10, 100), todayPoint(today)];
		const lowest = [...earlier(10, 100), todayPoint(95)];
		const back = [...earlier(1, null, 0), todayPoint(100, 2)];
		const histories = new Map<number, PricePoint[]>([
			[1, lowest],
			[2, back],
			[3, drop(88)],
			[4, drop(70)],
			[5, lowest],
			[6, []],
			[7, back],
			[8, drop(80)],
			[9, drop(80)],
			[10, [...earlier(1, 100, 4), todayPoint(100, 4)]]
		]);
		const deals = findDeals(wants, histories, TODAY);
		expect(deals.map((d) => [d.want.id, d.reason, d.dropPct])).toEqual([
			[4, 'drop', 30],
			[8, 'drop', 20],
			[9, 'drop', 20],
			[3, 'drop', 12],
			[7, 'back', null],
			[2, 'back', null],
			[5, 'lowest', null],
			[1, 'lowest', null]
		]);
	});

	it('skips wants missing from the histories map', () => {
		expect(findDeals([want(1, 'X')], new Map(), TODAY)).toEqual([]);
	});
});

describe('hasEnoughHistory', () => {
	it('is true when any release has at least 7 points', () => {
		expect(hasEnoughHistory(new Map([[1, earlier(3, 1)], [2, earlier(7, 1)]]))).toBe(true);
	});
	it('is false otherwise', () => {
		expect(hasEnoughHistory(new Map([[1, earlier(6, 1)], [2, []]]))).toBe(false);
		expect(hasEnoughHistory(new Map())).toBe(false);
	});
});

describe('dealsView', () => {
	it('shows deals whenever any exist, even with short history', () => {
		expect(dealsView(1, false, 5)).toBe('deals');
		expect(dealsView(2, true, 5)).toBe('deals');
	});
	it('collects history when there are no deals and history is short', () => {
		expect(dealsView(0, false, 5)).toBe('collecting');
	});
	it('reports no opportunities when history is enough but nothing qualifies', () => {
		expect(dealsView(0, true, 5)).toBe('none');
	});
	it('is empty when the wantlist is empty', () => {
		expect(dealsView(0, false, 0)).toBe('empty');
		expect(dealsView(0, true, 0)).toBe('empty');
	});
});

describe('shiftDay', () => {
	it('shifts a UTC day string in both directions', () => {
		expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
		expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
	});
});

describe('sortWantsByPrice', () => {
	const NOW = Date.parse('2026-06-30T12:00:00Z');
	const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
	const want = (id: number, title: string, lowestPrice: number | null, priceCheckedAt: string | null) =>
		({ id, title, lowestPrice, priceCheckedAt }) as unknown as WantItem;

	it('sorts a stale price as missing, not by its old number', () => {
		const sorted = sortWantsByPrice(
			[want(1, 'B stale cheap', 1, hoursAgo(7)), want(2, 'A fresh dear', 50, hoursAgo(1)), want(3, 'C fresh cheap', 10, hoursAgo(5)), want(4, 'D never', null, null)],
			NOW
		);
		expect(sorted.map((w) => w.id)).toEqual([3, 2, 1, 4]);
	});
});
