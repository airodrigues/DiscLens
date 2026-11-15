import { describe, expect, it } from 'vitest';
import { parseDiscogsMoney, formatDiscogsMoney } from '../../src/lib/money';

describe('parseDiscogsMoney', () => {
	it.each([
		['R$3,095.64', 3095.64],
		['R$12,333.62', 12333.62],
		['R$ 86.400,00', 86400],
		['€1.234,56', 1234.56],
		['$1,234.56', 1234.56],
		['US$ 1,234.56', 1234.56],
		['CA$99.5', 99.5],
		['A$12', 12],
		['MX$1,000', 1000],
		['£1,234,567.89', 1234567.89],
		['¥12,345', 12345],
		['CHF 1\'234.50', 1234.5],
		['SEK 1,234.50', 1234.5],
		['1234,5 kr', 1234.5],
		['R$ 0.99', 0.99],
		['R$ 12.5', 12.5],
		['R$ 1.234.567', 1234567]
	])('parses %s', (text, n) => expect(parseDiscogsMoney(text)).toBeCloseTo(n, 2));

	it.each(['', 'abc', '-R$5.00', 'R$ -5', 'R$', '1,2,3.4.5x', 'R$1.23.45'])('rejects %j', (text) =>
		expect(parseDiscogsMoney(text)).toBeNull()
	);
});

describe('formatDiscogsMoney', () => {
	it('keeps the original text when it cannot be parsed or the currency is unknown', () => {
		expect(formatDiscogsMoney('garbage', 'BRL')).toBe('garbage');
	});
	it('formats in the active locale', () => {
		const pt = formatDiscogsMoney('R$12,333.62', 'BRL', 'pt').replace(/\s/g, ' ');
		const en = formatDiscogsMoney('R$12,333.62', 'BRL', 'en');
		expect(pt).toBe('R$ 12.333,62');
		expect(en).toBe('R$12,333.62');
	});
});
