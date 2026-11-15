import { describe, expect, it } from 'vitest';
import { mainPriceFontSize } from '../../src/lib/format';

describe('mainPriceFontSize', () => {
	it('keeps 32px for short figures and drops to 26px for long ones', () => {
		expect(mainPriceFontSize('R$ 82,00')).toBe(32);
		expect(mainPriceFontSize('R$ 210,00')).toBe(32);
		expect(mainPriceFontSize('R$ 999,99')).toBe(32);
		expect(mainPriceFontSize('R$ 1.234,50')).toBe(26);
		expect(mainPriceFontSize('R$ 12.345,00')).toBe(22);
		expect(mainPriceFontSize('R$ 10.000,00')).toBe(22);
		expect(mainPriceFontSize('—')).toBe(32);
	});
});
