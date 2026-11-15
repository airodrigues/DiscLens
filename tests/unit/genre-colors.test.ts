import { describe, expect, it } from 'vitest';
import { slotClass } from '../../src/lib/genre-colors';

describe('slotClass', () => {
	it('maps slots 1..6 to series classes and 0 to the neutral bar', () => {
		expect(slotClass(1)).toBe('bg-s1');
		expect(slotClass(6)).toBe('bg-s6');
		expect(slotClass(0)).toBe('bg-bar');
	});
});
