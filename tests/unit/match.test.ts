import { describe, expect, it } from 'vitest';
import { matchRelease, type LibraryEntry } from '../../src/lib/match';

const entry = (releaseId: number, masterId: number | null, status: 'have' | 'want'): LibraryEntry => ({
	releaseId,
	masterId,
	title: 't',
	artist: 'a',
	year: null,
	thumb: null,
	status
});

describe('matchRelease', () => {
	it('is none for an empty library', () => {
		expect(matchRelease({ id: 1, masterId: 10 }, [])).toBe('none');
	});
	it('same id in have is have', () => {
		expect(matchRelease({ id: 1, masterId: 10 }, [entry(1, 10, 'have')])).toBe('have');
	});
	it('same id in want is want', () => {
		expect(matchRelease({ id: 1, masterId: null }, [entry(1, null, 'want')])).toBe('want');
	});
	it('same master, other id, in have is have-other', () => {
		expect(matchRelease({ id: 2, masterId: 10 }, [entry(1, 10, 'have')])).toBe('have-other');
	});
	it('same master, other id, in want is want-other', () => {
		expect(matchRelease({ id: 2, masterId: 10 }, [entry(1, 10, 'want')])).toBe('want-other');
	});
	it('id in want and master in have is want (want beats have-other)', () => {
		expect(matchRelease({ id: 2, masterId: 10 }, [entry(2, 10, 'want'), entry(1, 10, 'have')])).toBe('want');
	});
	it('have beats want when both match the id', () => {
		expect(matchRelease({ id: 1, masterId: 10 }, [entry(1, 10, 'want'), entry(1, 10, 'have')])).toBe('have');
	});
	it('have-other beats want-other', () => {
		expect(matchRelease({ id: 3, masterId: 10 }, [entry(1, 10, 'want'), entry(2, 10, 'have')])).toBe('have-other');
	});
	it('null master on both sides never matches by master', () => {
		expect(matchRelease({ id: 2, masterId: null }, [entry(1, null, 'have')])).toBe('none');
	});
	it('different master and id is none', () => {
		expect(matchRelease({ id: 2, masterId: 11 }, [entry(1, 10, 'have')])).toBe('none');
	});
});
