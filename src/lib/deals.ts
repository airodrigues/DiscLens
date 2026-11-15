import { isFresh } from './freshness';
import type { Deal, DealInputs, WantItem } from './types';

export type { Deal, DealInputs };
export type DealReason = Deal['reason'];

const MIN_DAYS = 7;
const DROP_THRESHOLD = 0.9;
/** The "recent" window of the drop rule and the snapshot history loaded for it (the SQL aggregate uses both). */
export const WINDOW_DAYS = 30;
export const HISTORY_DAYS = 60;

/** 'YYYY-MM-DD' shifted by `days` (UTC). */
export function shiftDay(day: string, days: number): string {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/**
 * Decides whether today's snapshot makes a wanted record a price opportunity, from the summarised history.
 * Precedence: drop > back > lowest.
 */
export function evaluateDeal(h: DealInputs): { reason: DealReason; dropPct: number | null } | null {
	if (h.todayCopies === null || h.todayPrice === null) return null;
	const price = h.todayPrice;

	if (h.recentCount >= MIN_DAYS) {
		const average = h.recentSum / h.recentCount;
		if (price <= average * DROP_THRESHOLD) {
			return { reason: 'drop', dropPct: Math.round((1 - price / average) * 100) };
		}
	}

	if (h.previousCopies === 0 && h.todayCopies > 0) return { reason: 'back', dropPct: null };

	if (h.earlierCount >= MIN_DAYS && h.earlierMin !== null && price < h.earlierMin) {
		return { reason: 'lowest', dropPct: null };
	}
	return null;
}

const REASON_ORDER: Record<DealReason, number> = { drop: 0, back: 1, lowest: 2 };

/** A want with the summary of its snapshots; `title` is only the tie-break of the ranking. */
export interface DealCandidate {
	id: number;
	title: string;
	inputs: DealInputs;
}
export interface RankedDeal {
	id: number;
	reason: DealReason;
	dropPct: number | null;
}

/** Candidates that are deals today: drops (largest first), then back, then lowest; ties by title. */
export function rankDeals(candidates: DealCandidate[]): RankedDeal[] {
	const ranked: Array<RankedDeal & { title: string }> = [];
	for (const c of candidates) {
		const result = evaluateDeal(c.inputs);
		if (result) ranked.push({ id: c.id, title: c.title, reason: result.reason, dropPct: result.dropPct });
	}
	return ranked
		.sort(
			(a, b) =>
				REASON_ORDER[a.reason] - REASON_ORDER[b.reason] ||
				(b.dropPct ?? 0) - (a.dropPct ?? 0) ||
				a.title.localeCompare(b.title)
		)
		.map(({ id, reason, dropPct }) => ({ id, reason, dropPct }));
}

/** True when any release has at least 7 daily snapshots. */
export function hasEnoughHistory(candidates: Array<{ inputs: DealInputs }>): boolean {
	return candidates.some((c) => c.inputs.points >= MIN_DAYS);
}

export type DealsView = 'deals' | 'collecting' | 'none' | 'empty';

/** Which deals-page state to show: any deal wins; otherwise depends on how much history exists. */
export function dealsView(dealCount: number, enoughHistory: boolean, wantCount: number): DealsView {
	if (wantCount === 0) return 'empty';
	if (dealCount > 0) return 'deals';
	return enoughHistory ? 'none' : 'collecting';
}

/**
 * The wantlist cheapest first. A price that is not fresh (six hours, see freshness.ts) is never shown, so it sorts
 * as missing, not by its old number; wants without a usable price go last, then by title.
 */
export function sortWantsByPrice(wants: WantItem[], now: number = Date.now()): WantItem[] {
	const usable = (w: WantItem) => (w.lowestPrice !== null && isFresh(w.priceCheckedAt, now) ? w.lowestPrice : Infinity);
	return [...wants].sort((a, b) => usable(a) - usable(b) || a.title.localeCompare(b.title));
}
