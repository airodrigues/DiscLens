import { m } from '#lib/paraglide/messages.js';
import type { Deal } from '#lib/types.js';

/** Text of the reason tag shown next to a deal. */
export function reasonLabel(deal: Deal): string {
	if (deal.reason === 'drop') return m.deals_reason_drop({ pct: deal.dropPct ?? 0 });
	return deal.reason === 'back' ? m.deals_reason_back() : m.deals_reason_lowest();
}
