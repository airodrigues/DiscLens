import { describe, expect, it } from 'vitest';
import { m } from '../../src/lib/paraglide/messages.js';
import { relativeTime } from '../../src/lib/time';

const NOW = Date.parse('2026-11-14T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('relativeTime', () => {
	it('formats one day ago in pt-BR with Intl wording', () => {
		const expected = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' }).format(-1, 'day');
		expect(relativeTime(ago(DAY), 'pt-BR', NOW)).toBe(expected);
	});
	it('formats hours', () => {
		expect(relativeTime(ago(3 * HOUR), 'pt-BR', NOW)).toBe('há 3 horas');
	});
	it('formats minutes', () => {
		expect(relativeTime(ago(5 * MIN), 'en-US', NOW)).toBe('5 minutes ago');
	});
	it('says "just now" under a minute, localized', () => {
		expect(relativeTime(ago(45_000), 'pt-BR', NOW)).toBe(m.time_now({}, { locale: 'pt' }));
		expect(relativeTime(ago(45_000), 'en-US', NOW)).toBe(m.time_now({}, { locale: 'en' }));
		expect(relativeTime(ago(45_000), 'en-US', NOW)).toBe('just now');
	});
	it('formats days in en-US', () => {
		expect(relativeTime(ago(2 * DAY), 'en-US', NOW)).toBe('2 days ago');
	});
	it('switches to months at 30 days', () => {
		const expected = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' }).format(-1, 'month');
		expect(relativeTime(ago(40 * DAY), 'en-US', NOW)).toBe(expected);
	});
	it('never returns a negative time for a future timestamp', () => {
		expect(relativeTime(new Date(NOW + HOUR).toISOString(), 'en-US', NOW)).toBe('just now');
	});
});
