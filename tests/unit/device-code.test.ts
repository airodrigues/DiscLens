import { describe, expect, it } from 'vitest';
import { cleanCode, codeExpired } from '../../src/lib/device-code';

describe('cleanCode', () => {
	it.each([
		['123456', '123456'],
		['123 456', '123456'],
		['123-456', '123456'],
		[' 12a3b4c5d6 ', '123456'],
		['12345678', '123456'],
		['abc', ''],
		['', '']
	])('%j becomes %j', (raw, clean) => expect(cleanCode(raw)).toBe(clean));
});

describe('codeExpired', () => {
	const at = '2026-11-15T12:10:00.000Z';
	it('is false before the instant and true from it on', () => {
		expect(codeExpired(at, Date.parse(at) - 1)).toBe(false);
		expect(codeExpired(at, Date.parse(at))).toBe(true);
		expect(codeExpired(at, Date.parse(at) + 60_000)).toBe(true);
	});
	it('an unreadable instant counts as expired', () => expect(codeExpired('nope', 0)).toBe(true));
});
