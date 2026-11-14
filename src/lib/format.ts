import { getLocale } from '#lib/paraglide/runtime.js';

/** BCP-47 tag for `Intl` and `toLocaleString`: pt -> pt-BR, en -> en-US. */
export function intlLocale(locale: string = getLocale()): string {
	return locale === 'pt' ? 'pt-BR' : 'en-US';
}

/** Currency amount in the active locale; falls back to the bare number for an unknown currency code. */
export function formatPrice(value: number, currency: string, maximumFractionDigits?: number): string {
	try {
		return new Intl.NumberFormat(intlLocale(), { style: 'currency', currency, maximumFractionDigits }).format(value);
	} catch {
		return String(value);
	}
}

/** Font size (px) of the big price figure: 32 while the formatted text fits the half-width column, else 26. */
export function mainPriceFontSize(formatted: string): 32 | 26 {
	return formatted.length <= 8 ? 32 : 26;
}
