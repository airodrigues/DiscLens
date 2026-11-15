import { describe, expect, it } from 'vitest';
import { relativeTime } from '../../src/lib/time';

const NOW = new Date('2026-11-14T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const JUST_NOW = 'just-now-marker';

describe('relativeTime', () => {
	it('says "ontem" for one day ago in pt-BR', () => {
		expect(relativeTime(ago(DAY), 'pt-BR', JUST_NOW, NOW)).toBe('ontem');
	});
	it('formats hours in pt-BR', () => {
		expect(relativeTime(ago(3 * HOUR), 'pt-BR', JUST_NOW, NOW)).toBe('há 3 horas');
	});
	it('formats minutes in en-US', () => {
		expect(relativeTime(ago(5 * MIN), 'en-US', JUST_NOW, NOW)).toBe('5 minutes ago');
	});
	it('returns the supplied justNow text under a minute', () => {
		expect(relativeTime(ago(45_000), 'pt-BR', JUST_NOW, NOW)).toBe(JUST_NOW);
	});
	it('formats days in en-US', () => {
		expect(relativeTime(ago(2 * DAY), 'en-US', JUST_NOW, NOW)).toBe('2 days ago');
	});
	it('switches to months at 30 days', () => {
		expect(relativeTime(ago(40 * DAY), 'pt-BR', JUST_NOW, NOW)).toBe('mês passado');
		expect(relativeTime(ago(40 * DAY), 'en-US', JUST_NOW, NOW)).toBe('last month');
	});
	it('treats a future timestamp as just now', () => {
		expect(relativeTime(new Date(NOW.getTime() + HOUR).toISOString(), 'en-US', JUST_NOW, NOW)).toBe(
			JUST_NOW
		);
	});
});

describe('relativeTime with an unparseable date', () => {
	it('returns null instead of throwing, so the caller shows the "never synced" text', () => {
		for (const bad of ['', 'not a date', 'undefined', 'NaN', '2026-13-45']) {
			expect(() => relativeTime(bad, 'en-US', JUST_NOW, NOW), bad).not.toThrow();
			expect(relativeTime(bad, 'en-US', JUST_NOW, NOW), bad).toBeNull();
		}
	});
});
