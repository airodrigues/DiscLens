import { describe, expect, it } from 'vitest';
import { normalizeText } from '../../src/lib/text';

describe('normalizeText', () => {
	it('strips accents, lowercases and collapses whitespace', () => {
		expect(normalizeText('  Tábua de  ESMERALDA ')).toBe('tabua de esmeralda');
		expect(normalizeText('Maré')).toBe('mare');
	});
	it('handles empty input', () => {
		expect(normalizeText('   ')).toBe('');
	});
});
