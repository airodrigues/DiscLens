/** Search-friendly form of a string: no accents, lowercase, single spaces, trimmed. */
export function normalizeText(s: string): string {
	return s
		.normalize('NFD')
		.replace(/\p{M}+/gu, '')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();
}
