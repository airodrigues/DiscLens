import { describe, expect, it } from 'vitest';
import { FRESH_MS, isFresh } from '../../src/lib/freshness';

const NOW = Date.parse('2026-11-15T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const H = 3_600_000;

describe('isFresh', () => {
	it('FRESH_MS is six hours', () => expect(FRESH_MS).toBe(21_600_000));
	it('5 h 59 m is fresh', () => expect(isFresh(ago(6 * H - 60_000), NOW)).toBe(true));
	it('exactly 6 h is not fresh', () => expect(isFresh(ago(6 * H), NOW)).toBe(false));
	it('7 h is not fresh', () => expect(isFresh(ago(7 * H), NOW)).toBe(false));
	it('null, undefined, empty and garbage are not fresh', () => {
		expect(isFresh(null, NOW)).toBe(false);
		expect(isFresh(undefined, NOW)).toBe(false);
		expect(isFresh('', NOW)).toBe(false);
		expect(isFresh('not a date', NOW)).toBe(false);
	});
});
