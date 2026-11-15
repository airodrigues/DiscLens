import { describe, expect, it } from 'vitest';
import css from '../../src/app.css?raw';

// Component sources, to check which text colours land on which backgrounds.
const components = import.meta.glob(['../../src/**/*.svelte'], { query: '?raw', import: 'default', eager: true }) as Record<
	string,
	string
>;

const token = (name: string): string => {
	const hex = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
	if (!hex) throw new Error(`token ${name} not found`);
	return hex;
};

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

describe('contrast (WCAG AA, 4.5:1 for text)', () => {
	it('computes known ratios', () => {
		expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
		expect(contrast('#777777', '#777777')).toBeCloseTo(1, 5);
	});

	const pairs: Array<[string, string, string]> = [
		['ink', 'bg', 'body text'],
		['muted', 'bg', 'muted text (also placeholders) on the page'],
		['accent', 'bg', 'accent text on the page'],
		['bg', 'accent', 'text on accent fills (buttons, want band)'],
		['bg', 'ink', 'text on ink fills (have band)']
	];
	for (const [fg, bg, what] of pairs) {
		it(`${what}: ${fg} on ${bg}`, () => {
			expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
		});
	}

	it('uses the intended token values', () => {
		expect(token('muted').toLowerCase()).toBe('#a39d92');
		expect(token('bg').toLowerCase()).toBe('#1c1b19');
	});

	const seriesSlots = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
	for (const slot of seriesSlots) {
		it(`series ${slot} is visible on the page (3:1 non-text contrast)`, () => {
			expect(contrast(token(slot), token('bg'))).toBeGreaterThanOrEqual(3);
		});
	}

	it('map1 (lowest map step) is visible on the page (2.2:1)', () => {
		expect(contrast(token('map1'), token('bg'))).toBeGreaterThanOrEqual(2.2);
	});

	it('never puts muted (or other low-contrast token) text on a filled band', () => {
		const offenders: string[] = [];
		for (const [file, source] of Object.entries(components)) {
			for (const found of source.matchAll(/class(?::\w+)?=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
				const classes = found[1] ?? found[2] ?? '';
				const filled = /\bbg-(accent|ink)\b/.test(classes);
				const lowText = /\btext-(muted|bar|series3|series4|line)\b/.test(classes);
				if (filled && lowText) offenders.push(`${file}: ${classes}`);
			}
		}
		expect(offenders).toEqual([]);
	});
});
