import { describe, expect, it } from 'vitest';
import { shareLayout, type ShareFormat, type ShareLine } from '../../src/lib/badge/layout';
import en from '../../messages/en.json';
import pt from '../../messages/pt.json';

const formats: ShareFormat[] = ['square', 'stories'];

describe('shareLayout', () => {
	it('has the export sizes', () => {
		expect(shareLayout('square')).toMatchObject({ width: 1080, height: 1080, topBar: 10 });
		expect(shareLayout('stories')).toMatchObject({ width: 1080, height: 1920, topBar: 12 });
	});

	for (const f of formats) {
		it(`${f}: everything is inside the canvas and the badge is centered`, () => {
			const l = shareLayout(f);
			expect(l.badge.x + l.badge.size / 2).toBeCloseTo(l.width / 2, 5);
			expect(l.badge.y).toBeGreaterThanOrEqual(l.topBar);
			expect(l.badge.y + l.badge.size).toBeLessThanOrEqual(l.height);
			for (const line of l.lines) {
				expect(line.x).toBeGreaterThanOrEqual(0);
				expect(line.x).toBeLessThanOrEqual(l.width);
				expect(line.y - line.size).toBeGreaterThanOrEqual(l.topBar);
				expect(line.y).toBeLessThanOrEqual(l.height);
			}
		});

		it(`${f}: none touches the badge`, () => {
			const l = shareLayout(f);
			const eyebrow = l.lines.find((x) => x.key === 'eyebrow')!;
			const genre = l.lines.find((x) => x.key === 'genre')!;
			expect(genre.y - genre.size).toBeGreaterThanOrEqual(l.badge.y + l.badge.size);
			expect(eyebrow.y).toBeLessThanOrEqual(l.badge.y);
		});

		it(`${f}: has genre, stat, styles, user, attribution and footer lines`, () => {
			const keys = shareLayout(f).lines.map((x) => x.key);
			for (const k of ['eyebrow', 'genre', 'stat', 'styles', 'user', 'attribution', 'brand', 'footer']) expect(keys).toContain(k);
		});

		it(`${f}: attribution sits above the brand, in muted mono`, () => {
			const l = shareLayout(f);
			const a = l.lines.find((x) => x.key === 'attribution')!;
			const foot = l.lines.find((x) => x.key === 'brand')!;
			expect(a.font).toBe('mono');
			expect(a.color).toBe('muted');
			expect(a.y).toBeLessThan(foot.y);
			expect(foot.y - a.y).toBeLessThan(120);
			const genre = l.lines.find((x) => x.key === 'genre')!;
			expect(a.size).toBeLessThan(genre.size);
		});
	}

	for (const f of formats) {
		it(`${f}: DiscLens is larger than the attribution and every Discogs line`, () => {
			const l = shareLayout(f);
			const brand = l.lines.find((x) => x.key === 'brand')!;
			expect(brand.font).toBe('sans');
			expect(brand.weight).toBeGreaterThanOrEqual(600);
			expect(brand.color).toBe('ink');
			expect(brand.size).toBeGreaterThan(l.lines.find((x) => x.key === 'attribution')!.size);
			const texts = sampleText('x'.repeat(8));
			for (const locale of [en, pt]) {
				const t = { ...texts, eyebrow: locale.share_eyebrow, attribution: locale.attribution_data };
				for (const line of l.lines) {
					if (/discogs/i.test(String(t[line.key] ?? ''))) expect(brand.size).toBeGreaterThan(line.size);
				}
			}
			expect(en.share_eyebrow).not.toMatch(/discogs/i);
			expect(pt.share_eyebrow).not.toMatch(/discogs/i);
		});

		for (const username of ['a', 'x'.repeat(40)]) {
			it(`${f}: every line is inside the canvas and no boxes overlap (user ${username.length} chars)`, () => {
				const l = shareLayout(f);
				const t = sampleText(username);
				const boxes = l.lines
					.filter((x) => t[x.key])
					.map((x) => ({ key: x.key, ...box(x, String(t[x.key]), l.margin, l.width) }));
				for (const b of boxes) {
					expect(b.x0, b.key).toBeGreaterThanOrEqual(0);
					expect(b.x1, b.key).toBeLessThanOrEqual(l.width);
					expect(b.y1, b.key).toBeLessThanOrEqual(l.height);
				}
				for (let i = 0; i < boxes.length; i++)
					for (let j = i + 1; j < boxes.length; j++) {
						const a = boxes[i], b = boxes[j];
						const hit = a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
						expect(hit, `${a.key} vs ${b.key}`).toBe(false);
					}
			});
		}
	}

	it('square: the user line is clamped so a long name stops before the URL and brand', () => {
		const l = shareLayout('square');
		const user = l.lines.find((x) => x.key === 'user')!;
		expect(user.maxWidth).toBeGreaterThan(0);
		const others = l.lines.filter((x) => (x.key === 'footer' || x.key === 'brand') && x.y > user.y - user.size);
		for (const o of others) {
			const w = Math.min(String(sampleText('x')[o.key]).length * o.size * 0.6, 1e9);
			expect(user.x + user.maxWidth!).toBeLessThan(o.x - w);
		}
	});
});

function sampleText(username: string): Record<ShareLine['key'], string> {
	return {
		eyebrow: en.share_eyebrow,
		genre: 'Rock',
		stat: '41% of 1,234 releases',
		styles: 'Prog Rock · Psychedelic Rock · Hard Rock',
		user: '@' + username,
		attribution: en.attribution_data,
		brand: 'DiscLens',
		footer: 'toolcraftweb.com/disclens'
	};
}

// Measure-free bound: glyph width ~ 0.6 em; the user line is clamped by its maxWidth.
function box(line: ShareLine, text: string, margin: number, width: number) {
	let w = text.length * line.size * 0.6;
	w = Math.min(w, line.maxWidth ?? width - 2 * margin);
	const x0 = line.align === 'left' ? line.x : line.align === 'right' ? line.x - w : line.x - w / 2;
	return { x0, x1: x0 + w, y0: line.y - line.size, y1: line.y };
}
