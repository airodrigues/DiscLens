import { isFresh } from '../freshness';
import { HISTORY_DAYS, hasEnoughHistory, rankDeals, shiftDay, WINDOW_DAYS, type DealCandidate } from '../deals';
import type { Deal, User, WantItem } from '../types';
import { getWants, getWantsByIds } from './db/library';

interface InputsRow {
	release_id: number;
	title: string;
	points: number;
	today_price: number | null;
	today_copies: number | null;
	prev_copies: number | null;
	recent_n: number;
	recent_sum: number | null;
	earlier_n: number;
	earlier_min: number | null;
	/** When the want's current price was last checked (null = never). */
	checked_at: string | null;
}

/**
 * The current price and copies come from release_prices (the want's latest check, kept only while fresh, so a deal
 * does not vanish at UTC midnight before the next refresh); the snapshots are history only. One aggregate over the snapshots of the user's wants, one row per want that has any snapshot in the window:
 * exactly the numbers the deal rule needs (see DealInputs), so no snapshot row travels to the Worker. `?1` user,
 * `?2` today, `?3` first day of the history, `?4` first day of the 30-day average. Everything is matched on the user's id, and prices are always in the user's current currency. The previous
 * snapshot is one primary-key seek per release. Newest wants first, like the wantlist, so equal titles rank the
 * same way they always did.
 *
 * History is every snapshot before the DAY OF THE CURRENT PRICE (`cutoff`: the earlier of ?2 and the day of
 * p.checked_at). Just after UTC midnight ?2 is already the next day while the price still being shown was checked, and
 * snapshotted, the evening before: that snapshot is the current price itself and must not count as history, or a
 * "back in stock", "lowest" or "drop" would vanish at midnight. `ps` is the inner alias of the previous-copies
 * subquery (it must not shadow the release_prices alias `p`).
 */
const CUTOFF = 'COALESCE(MIN(?2, substr(p.checked_at, 1, 10)), ?2)';
const INPUTS_SQL = `SELECT s.release_id AS release_id, MIN(r.title) AS title, COUNT(*) AS points,
		MAX(p.lowest_price) AS today_price,
		MAX(p.num_for_sale) AS today_copies,
		(SELECT ps.num_for_sale FROM price_snapshots ps
		 WHERE ps.user_id = s.user_id AND ps.release_id = s.release_id AND ps.day < ${CUTOFF} AND ps.day >= ?3
		 ORDER BY ps.day DESC LIMIT 1) AS prev_copies,
		SUM(CASE WHEN s.day < ${CUTOFF} AND s.day >= ?4 AND s.lowest_price IS NOT NULL THEN 1 ELSE 0 END) AS recent_n,
		SUM(CASE WHEN s.day < ${CUTOFF} AND s.day >= ?4 THEN s.lowest_price END) AS recent_sum,
		SUM(CASE WHEN s.day < ${CUTOFF} AND s.lowest_price IS NOT NULL THEN 1 ELSE 0 END) AS earlier_n,
		MIN(CASE WHEN s.day < ${CUTOFF} THEN s.lowest_price END) AS earlier_min,
		MAX(p.checked_at) AS checked_at
	FROM wants w
	JOIN price_snapshots s ON s.user_id = w.user_id AND s.release_id = w.release_id AND s.day >= ?3
	JOIN releases r ON r.user_id = w.user_id AND r.id = w.release_id
	LEFT JOIN release_prices p ON p.user_id = w.user_id AND p.release_id = w.release_id
	WHERE w.user_id = ?1
	GROUP BY s.release_id
	ORDER BY MAX(w.date_added) DESC, s.release_id`;

const toCandidate = (r: InputsRow): DealCandidate => ({
	id: r.release_id,
	title: r.title,
	inputs: {
		points: r.points,
		todayPrice: r.today_price,
		todayCopies: r.today_copies,
		previousCopies: r.prev_copies,
		recentCount: r.recent_n,
		recentSum: r.recent_sum ?? 0,
		earlierCount: r.earlier_n,
		earlierMin: r.earlier_min
	}
});

export interface LoadedDeals {
	wantCount: number;
	/** The first `limit` deals (all by default), in ranking order, with their wants. */
	deals: Deal[];
	/** How many wants are deals today, whatever `limit` is. */
	dealCount: number;
	enoughHistory: boolean;
	/** The whole wantlist, only when the page needs it: no deal and too little history to judge ("collecting"). */
	collectingWants: WantItem[];
}

/**
 * The deals of `today` ('YYYY-MM-DD', UTC) for the user's wantlist, limited to wants whose price was checked within
 * six hours of `nowMs`. One D1 round trip for the count and the
 * aggregate, and one more only when there are wants to show (the deals themselves, or the whole wantlist while
 * history is still being collected).
 */
export async function loadDeals(
	db: D1Database,
	user: Pick<User, 'id' | 'currency'>,
	today: string,
	limit = Infinity,
	nowMs: number = Date.now()
): Promise<LoadedDeals> {
	const [counted, aggregated] = await db.batch([
		db.prepare('SELECT COUNT(*) AS n FROM wants WHERE user_id = ?').bind(user.id),
		db.prepare(INPUTS_SQL).bind(user.id, today, shiftDay(today, -HISTORY_DAYS), shiftDay(today, -WINDOW_DAYS))
	]);
	const wantCount = (counted.results[0] as { n: number } | undefined)?.n ?? 0;
	const rows = aggregated.results as unknown as InputsRow[];
	const candidates = rows.map(toCandidate);
	// Only a deal whose current price was checked within six hours may be shown or counted.
	const freshIds = new Set(rows.filter((r) => isFresh(r.checked_at, nowMs)).map((r) => r.release_id));
	const ranked = rankDeals(candidates).filter((d) => freshIds.has(d.id));
	const enoughHistory = hasEnoughHistory(candidates);
	if (ranked.length === 0 && wantCount > 0 && !enoughHistory) {
		return { wantCount, deals: [], dealCount: 0, enoughHistory, collectingWants: await getWants(db, user.id) };
	}
	const shown = ranked.slice(0, limit);
	const wants = new Map((await getWantsByIds(db, user.id, shown.map((d) => d.id))).map((w) => [w.id, w]));
	const deals = shown.map((d) => ({ want: wants.get(d.id)!, reason: d.reason, dropPct: d.dropPct }));
	return { wantCount, deals, dealCount: ranked.length, enoughHistory, collectingWants: [] };
}
