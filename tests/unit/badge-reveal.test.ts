import { describe, expect, it } from 'vitest';
import { shouldReveal } from '../../src/lib/badge/reveal';
import type { Badge } from '../../src/lib/types';

const badge = (genre: string): Badge => ({ genre, count: 20, total: 40, percent: 50, styles: [] });

describe('shouldReveal', () => {
	it('no badge: nothing to reveal', () => {
		expect(shouldReveal(null, null)).toBe(false);
		expect(shouldReveal(null, 'Rock')).toBe(false);
	});
	it('same genre as the seen one: no reveal', () => {
		expect(shouldReveal(badge('Rock'), 'Rock')).toBe(false);
	});
	it('first badge (nothing seen) or a different genre: reveal', () => {
		expect(shouldReveal(badge('Rock'), null)).toBe(true);
		expect(shouldReveal(badge('Jazz'), 'Rock')).toBe(true);
	});
	it('returning to an earlier genre is celebrated again: only the seen genre matters', () => {
		// Rock seen, then Jazz became the badge and was seen (seen = Jazz); back to Rock reveals again.
		expect(shouldReveal(badge('Rock'), 'Jazz')).toBe(true);
	});
});
