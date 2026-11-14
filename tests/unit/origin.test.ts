import { describe, expect, it } from 'vitest';
import { isSameOrigin } from '../../src/lib/server/origin';

const url = new URL('https://toolcraftweb.com/disclens/api/account');
const req = (origin?: string) => new Request(url, { method: 'DELETE', headers: origin ? { origin } : {} });

describe('isSameOrigin', () => {
	it('accepts only an exactly matching Origin', () => {
		expect(isSameOrigin(req('https://toolcraftweb.com'), url)).toBe(true);
		expect(isSameOrigin(req(), url)).toBe(false);
		expect(isSameOrigin(req('https://evil.example'), url)).toBe(false);
		expect(isSameOrigin(req('http://toolcraftweb.com'), url)).toBe(false);
		expect(isSameOrigin(req('null'), url)).toBe(false);
	});
});
