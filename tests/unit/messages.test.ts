import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import pt from '../../messages/pt.json';

// Source files of the app (the generated Paraglide output excluded), read as text.
const sources = import.meta.glob(['../../src/**/*.{svelte,ts}', '!../../src/lib/paraglide/**'], {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;
const code = Object.values(sources).join('\n');

const keysOf = (messages: Record<string, unknown>) => Object.keys(messages).filter((k) => !k.startsWith('$'));
const ptKeys = keysOf(pt);
const enKeys = keysOf(en);
const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();

describe('messages', () => {
	it('pt and en have exactly the same keys', () => {
		expect(enKeys.filter((k) => !ptKeys.includes(k))).toEqual([]);
		expect(ptKeys.filter((k) => !enKeys.includes(k))).toEqual([]);
	});

	it('every key takes the same parameters in both languages', () => {
		for (const k of ptKeys) {
			expect(params((en as Record<string, string>)[k] ?? ''), k).toEqual(params((pt as Record<string, string>)[k]));
		}
	});

	it('no text is empty', () => {
		for (const k of ptKeys) expect((pt as Record<string, string>)[k].trim(), `pt.${k}`).not.toBe('');
		for (const k of enKeys) expect((en as Record<string, string>)[k].trim(), `en.${k}`).not.toBe('');
	});

	it('every key is used by the app', () => {
		const unused = ptKeys.filter((k) => !new RegExp(`\\bm\\.${k}\\b`).test(code));
		expect(unused).toEqual([]);
	});

	it('the app only uses keys that exist', () => {
		const used = [...code.matchAll(/\bm\.([a-z][a-z0-9_]*)\(/g)].map((x) => x[1]);
		expect([...new Set(used)].filter((k) => !ptKeys.includes(k))).toEqual([]);
	});
});
