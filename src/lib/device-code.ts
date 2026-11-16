// Helpers for the 6-digit device code (landing input and the code shown in Settings).

export const CODE_LENGTH = 6;

/** What the code input keeps of whatever was typed or pasted ("123 456", "123-456", letters): digits only, at most six. */
export const cleanCode = (raw: string): string => raw.replace(/\D/g, '').slice(0, CODE_LENGTH);

/** True once the code's expiry instant (ISO) has passed on the shared clock. An unreadable instant counts as expired. */
export function codeExpired(expiresAt: string, nowMs: number): boolean {
	const at = Date.parse(expiresAt);
	return !Number.isFinite(at) || nowMs >= at;
}
