import type { PricePoint } from '../../types';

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
