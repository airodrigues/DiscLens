import { describe, expect, it } from 'vitest';
import { jsonLd } from '../../src/lib/seo';

describe('jsonLd', () => {
	it('escapes characters that could close the script element', () => {
		const out = jsonLd({ a: '</script><b>&' });
		expect(out).not.toContain('<');
		expect(out).not.toContain('>');
		expect(out).not.toContain('&');
		expect(out).toContain('\\u003c/script\\u003e');
		expect(JSON.parse(out)).toEqual({ a: '</script><b>&' });
	});
});
