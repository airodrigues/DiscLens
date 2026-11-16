import { describe, expect, it } from 'vitest';
import { foldByMaster } from '../../src/lib/track-results';
import type { ReleaseWithStatus } from '../../src/lib/types';

const r = (id: number, masterId: number | null) => ({ id, masterId, status: 'none' }) as unknown as ReleaseWithStatus;

describe('foldByMaster', () => {
	it('two pressings of one master fold to the first', () => {
		const out = foldByMaster([r(1, 10)], [r(2, 10), r(3, 11), r(4, 11)]);
		expect(out.map((x) => x.id)).toEqual([1, 3]);
	});
	it('folds inside one incoming page too', () => {
		expect(foldByMaster([], [r(1, 5), r(2, 5)]).map((x) => x.id)).toEqual([1]);
	});
	it('null masters never fold', () => {
		expect(foldByMaster([r(1, null)], [r(2, null), r(3, null)]).map((x) => x.id)).toEqual([1, 2, 3]);
	});
	it('a repeated release id is never appended, with or without a master', () => {
		expect(foldByMaster([r(1, null), r(2, 10)], [r(1, null), r(2, 10), r(3, null), r(3, null)]).map((x) => x.id)).toEqual([1, 2, 3]);
	});
	it('a page that adds nothing returns the same array', () => {
		const shown = [r(1, 10)];
		expect(foldByMaster(shown, [r(2, 10)])).toBe(shown);
		expect(foldByMaster(shown, [])).toBe(shown);
	});
});
