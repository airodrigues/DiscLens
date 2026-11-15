import { formatPrice } from './format';

/**
 * Parses a money string as Discogs sends it ("R$3,095.64", "€1.234,56", "¥12,345") into a number.
 * Currency symbols, letters and spaces are ignored. With both ',' and '.' the last one is the decimal
 * separator; with a single kind, it is decimal only when followed by 1-2 final digits and appears once.
 * Negative or malformed text gives null.
 */
export function parseDiscogsMoney(text: string): number | null {
	if (/-|−/.test(text)) return null;
	const s = text.replace(/[^\d.,]/g, '');
	if (!/^\d/.test(s) && !/\d/.test(s)) return null;
	if (!/^[\d.,]+$/.test(s) || s === '' || !/\d$/.test(s)) return null;
	const lastDot = s.lastIndexOf('.');
	const lastComma = s.lastIndexOf(',');
	const dec = Math.max(lastDot, lastComma);
	let intPart = s;
	let frac = '';
	if (dec >= 0) {
		const tail = s.slice(dec + 1);
		const sep = s[dec];
		const other = sep === '.' ? ',' : '.';
		const hasOther = s.includes(other);
		const sepCount = s.split(sep).length - 1;
		const isDecimal = hasOther ? true : sepCount === 1 && tail.length >= 1 && tail.length <= 2;
		if (isDecimal) {
			if (sepCount > 1 || tail.length === 0 || tail.length > 2) return null;
			intPart = s.slice(0, dec);
			frac = tail;
		}
	}
	// What is left of the integer part must be digits grouped in threes by the other separator.
	const groups = intPart.split(/[.,]/);
	if (groups.length > 1) {
		if (!/^\d{1,3}$/.test(groups[0]) || groups.slice(1).some((g) => !/^\d{3}$/.test(g))) return null;
		const seps = intPart.match(/[.,]/g)!;
		if (new Set(seps).size > 1) return null;
	}
	const n = Number(groups.join('') + (frac ? '.' + frac : ''));
	return Number.isFinite(n) ? n : null;
}

/** Discogs money text in the page's number format; the original text when it cannot be parsed. */
export function formatDiscogsMoney(text: string, currency: string, locale?: string): string {
	const n = parseDiscogsMoney(text);
	if (n === null) return text;
	return formatPrice(n, currency, undefined, locale);
}
