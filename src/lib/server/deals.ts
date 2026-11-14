import { findDeals, hasEnoughHistory, shiftDay } from '../deals';
import type { Deal, User, WantItem } from '../types';
import { getWants } from './db/library';
import { getPriceHistory } from './db/prices';

const HISTORY_DAYS = 60;

/** The user's wantlist, its deals for `today` ('YYYY-MM-DD', UTC) and whether history is long enough to judge. */
export async function loadDeals(
	db: D1Database,
	user: Pick<User, 'id' | 'currency'>,
	today: string
): Promise<{ wants: WantItem[]; deals: Deal[]; enoughHistory: boolean }> {
	const wants = await getWants(db, user.id, user.currency);
	const histories = await getPriceHistory(
		db,
		wants.map((w) => w.id),
		user.currency,
		shiftDay(today, -HISTORY_DAYS)
	);
	return { wants, deals: findDeals(wants, histories, today), enoughHistory: hasEnoughHistory(histories) };
}
