// Age limit of everything kept on the device for offline use. Pure; shared by the page code and the worker.
export const MAX_OFFLINE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** A clock that moved back slightly is tolerated; a date further in the future is not a real "saved at". */
const SKEW_MS = 5 * 60 * 1000;

/** True when `savedAt` (epoch ms, or a numeric string) is missing, invalid, in the future, or older than 30 days. */
export function isExpired(savedAt: unknown, now: number = Date.now()): boolean {
	const at = typeof savedAt === 'string' && savedAt.trim() !== '' ? Number(savedAt) : savedAt;
	if (typeof at !== 'number' || !Number.isFinite(at)) return true;
	const age = now - at;
	return age > MAX_OFFLINE_AGE_MS || age < -SKEW_MS;
}
