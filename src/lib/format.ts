import { getLocale } from '#lib/paraglide/runtime.js';

/** BCP-47 tag for `Intl` and `toLocaleString`: pt -> pt-BR, en -> en-US. */
export function intlLocale(locale: string = getLocale()): string {
	return locale === 'pt' ? 'pt-BR' : 'en-US';
}

/** Currency amount in the active locale; falls back to the bare number for an unknown currency code. */
export function formatPrice(value: number, currency: string, maximumFractionDigits?: number, locale?: string): string {
	try {
		return new Intl.NumberFormat(intlLocale(locale), { style: 'currency', currency, maximumFractionDigits }).format(value);
	} catch {
		return String(value);
	}
}

/** Font size (px) of the big price figure: 32 up to 9 characters ("R$ 999,99"), 26 for 10-11, 22 from 12 on. */
export function mainPriceFontSize(formatted: string): 32 | 26 | 22 {
	const n = formatted.length;
	return n <= 9 ? 32 : n <= 11 ? 26 : 22;
}
