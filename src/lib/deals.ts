import type { Deal, PricePoint, WantItem } from './types';

export type { Deal };
export type DealReason = Deal['reason'];

const MIN_DAYS = 7;
const WINDOW_DAYS = 30;
const DROP_THRESHOLD = 0.9;

/** 'YYYY-MM-DD' shifted by `days` (UTC). */
export function shiftDay(day: string, days: number): string {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/**
 * Decides whether today's snapshot makes a wanted record a price opportunity.
 * Precedence: drop > back > lowest. `today` is 'YYYY-MM-DD' (UTC); points are
 * compared by their `day` string, in any order.
 */
export function evaluateDeal(
	history: PricePoint[],
	today: string
): { reason: DealReason; dropPct: number | null } | null {
	const current = history.find((p) => p.day === today);
	if (!current || current.lowestPrice === null) return null;
	const price = current.lowestPrice;

	const earlier = history.filter((p) => p.day < today);
	const windowStart = shiftDay(today, -WINDOW_DAYS);
	const recentPrices = earlier
		.filter((p) => p.day >= windowStart && p.lowestPrice !== null)
		.map((p) => p.lowestPrice as number);

	if (recentPrices.length >= MIN_DAYS) {
		const average = recentPrices.reduce((sum, v) => sum + v, 0) / recentPrices.length;
		if (price <= average * DROP_THRESHOLD) {
			return { reason: 'drop', dropPct: Math.round((1 - price / average) * 100) };
		}
	}

	const previous = earlier.reduce<PricePoint | null>(
		(latest, p) => (latest === null || p.day > latest.day ? p : latest),
		null
	);
	if (previous && previous.numForSale === 0 && current.numForSale > 0) {
		return { reason: 'back', dropPct: null };
	}

	const earlierPrices = earlier.filter((p) => p.lowestPrice !== null).map((p) => p.lowestPrice as number);
	if (earlierPrices.length >= MIN_DAYS && earlierPrices.every((v) => price < v)) {
		return { reason: 'lowest', dropPct: null };
	}
	return null;
}

const REASON_ORDER: Record<DealReason, number> = { drop: 0, back: 1, lowest: 2 };

/** Wants that are deals today: drops (largest first), then back, then lowest; ties by title. */
export function findDeals(
	wants: WantItem[],
	histories: Map<number, PricePoint[]>,
	today: string
): Deal[] {
	const deals: Deal[] = [];
	for (const want of wants) {
		const history = histories.get(want.id);
		if (!history) continue;
		const result = evaluateDeal(history, today);
		if (result) deals.push({ want, reason: result.reason, dropPct: result.dropPct });
	}
	return deals.sort(
		(a, b) =>
			REASON_ORDER[a.reason] - REASON_ORDER[b.reason] ||
			(b.dropPct ?? 0) - (a.dropPct ?? 0) ||
			a.want.title.localeCompare(b.want.title)
	);
}

/** True when any release has at least 7 daily snapshots. */
export function hasEnoughHistory(histories: Map<number, PricePoint[]>): boolean {
	for (const points of histories.values()) if (points.length >= MIN_DAYS) return true;
	return false;
}

export type DealsView = 'deals' | 'collecting' | 'none' | 'empty';

/** Which deals-page state to show: any deal wins; otherwise depends on how much history exists. */
export function dealsView(dealCount: number, enoughHistory: boolean, wantCount: number): DealsView {
	if (wantCount === 0) return 'empty';
	if (dealCount > 0) return 'deals';
	return enoughHistory ? 'none' : 'collecting';
}
