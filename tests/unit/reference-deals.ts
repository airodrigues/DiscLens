// Reference (oracle) implementation of the deal rule, kept verbatim from before the SQL aggregate replaced it:
// builds every snapshot history in JS. Used only by the tests to prove the SQL path gives the same answers.
import type { Deal, PricePoint, WantItem } from '../../src/lib/types';
import { getWants } from '../../src/lib/server/db/library';


type DealReason = Deal['reason'];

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



// D1 allows at most 100 bound parameters per statement; two are used by currency and sinceDay.
const ID_CHUNK = 90;

/**
 * Daily price snapshots per release for one currency, from `sinceDay` (inclusive,
 * 'YYYY-MM-DD') on, ordered by day ascending. Every requested id gets a key;
 * releases without snapshots map to an empty array.
 */
export async function getPriceHistory(
	db: D1Database,
	releaseIds: number[],
	currency: string,
	sinceDay: string
): Promise<Map<number, PricePoint[]>> {
	const ids = [...new Set(releaseIds)];
	const result = new Map<number, PricePoint[]>(ids.map((id) => [id, []]));
	const statements: D1PreparedStatement[] = [];
	for (let i = 0; i < ids.length; i += ID_CHUNK) {
		const chunk = ids.slice(i, i + ID_CHUNK);
		statements.push(
			db
				.prepare(
					`SELECT release_id, day, lowest_price, num_for_sale FROM price_snapshots
					 WHERE currency = ? AND day >= ? AND release_id IN (${chunk.map(() => '?').join(',')})
					 ORDER BY release_id, day`
				)
				.bind(currency, sinceDay, ...chunk)
		);
	}
	if (statements.length === 0) return result;
	const batches = await db.batch<{
		release_id: number;
		day: string;
		lowest_price: number | null;
		num_for_sale: number;
	}>(statements);
	for (const batch of batches) {
		for (const r of batch.results) {
			result.get(r.release_id)!.push({ day: r.day, lowestPrice: r.lowest_price, numForSale: r.num_for_sale });
		}
	}
	return result;
}

const HISTORY_DAYS = 60;

/** The original loadDeals: all wants, then every snapshot of them, then the rule in JS. */
export async function referenceLoadDeals(
	db: D1Database,
	user: { id: number; currency: string },
	today: string
): Promise<{ wants: WantItem[]; deals: Deal[]; enoughHistory: boolean }> {
	const wants = await getWants(db, user.id, user.currency);
	const histories = await getPriceHistory(db, wants.map((w) => w.id), user.currency, shiftDay(today, -HISTORY_DAYS));
	return { wants, deals: findDeals(wants, histories, today), enoughHistory: hasEnoughHistory(histories) };
}
