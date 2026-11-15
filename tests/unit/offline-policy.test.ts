import { describe, expect, it } from 'vitest';
import { MAX_OFFLINE_AGE_MS, isExpired } from '../../src/lib/offline/age';
import { createWipeGuard, savePredatesWipe } from '../../src/lib/offline/guard';
import { isAppScreenPath, isDigPath, redirectEndsSession } from '../../src/lib/offline/paths';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 14, 12);

describe('isExpired', () => {
	it('keeps a copy 29 days old and drops one 31 days old', () => {
		expect(MAX_OFFLINE_AGE_MS).toBe(30 * DAY);
		expect(isExpired(NOW - 29 * DAY, NOW)).toBe(false);
		expect(isExpired(NOW - 31 * DAY, NOW)).toBe(true);
	});

	it('treats a missing or invalid date as expired', () => {
		for (const bad of [undefined, null, '', 'abc', NaN, Infinity, {}, []]) expect(isExpired(bad, NOW)).toBe(true);
	});

	it('accepts a numeric string (a stored header) and rejects a date far in the future', () => {
		expect(isExpired(String(NOW - DAY), NOW)).toBe(false);
		expect(isExpired(NOW + 2 * DAY, NOW)).toBe(true);
	});
});

describe('route classifier', () => {
	it('knows the app screens in both languages, with or without a trailing slash', () => {
		for (const p of ['/disclens/dig', '/disclens/dig/', '/disclens/en/settings', '/disclens/deals']) {
			expect(isAppScreenPath(p, '/disclens'), p).toBe(true);
		}
		for (const p of ['/disclens', '/disclens/', '/disclens/en', '/disclens/auth/login', '/disclens/digger']) {
			expect(isAppScreenPath(p, '/disclens'), p).toBe(false);
		}
		expect(isDigPath('/disclens/en/dig/', '/disclens')).toBe(true);
		expect(isDigPath('/disclens/dashboard', '/disclens')).toBe(false);
	});

	it('a trailing-slash redirect between app screens does not end the session', () => {
		expect(redirectEndsSession('/disclens/dig', '/disclens')).toBe(false);
		expect(redirectEndsSession('/disclens/en/dig', '/disclens')).toBe(false);
	});

	it('a redirect to the landing page or login ends the session', () => {
		expect(redirectEndsSession('/disclens', '/disclens')).toBe(true);
		expect(redirectEndsSession('/disclens/', '/disclens')).toBe(true);
		expect(redirectEndsSession('/disclens/en', '/disclens')).toBe(true);
		expect(redirectEndsSession('/disclens/auth/login', '/disclens')).toBe(true);
	});
});

describe('wipe guard', () => {
	it('a token taken before a wipe is no longer valid after it', () => {
		const guard = createWipeGuard();
		const before = guard.token();
		expect(guard.valid(before)).toBe(true);
		guard.wipe();
		expect(guard.valid(before)).toBe(false);
		expect(guard.valid(guard.token())).toBe(true);
	});

	it('a write started before a wipe does not land, and one that lands is undone', async () => {
		const guard = createWipeGuard();
		const store = new Set<string>();
		// Same shape as the worker: re-check right before the write, and again right after it.
		const write = async (token: number, wipeWhileWriting = false) => {
			await Promise.resolve();
			if (!guard.valid(token)) return;
			store.add('page');
			if (wipeWhileWriting) guard.wipe();
			if (!guard.valid(token)) store.delete('page');
		};
		const early = guard.token();
		const pending = write(early);
		guard.wipe();
		await pending;
		expect(store.size).toBe(0);
		await write(guard.token(), true);
		expect(store.size).toBe(0);
		await write(guard.token());
		expect(store.size).toBe(1);
	});
});

describe('savePredatesWipe', () => {
	it('refuses a save whose download started before the wipe', () => {
		expect(savePredatesWipe(1000, 900)).toBe(true);
		expect(savePredatesWipe(1000, 1000)).toBe(true);
		expect(savePredatesWipe(1000, 1100)).toBe(false);
		expect(savePredatesWipe(undefined, 1100)).toBe(false);
	});
});
