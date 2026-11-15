import { describe, expect, it } from 'vitest';
import { shareLayout, type ShareFormat } from '../../src/lib/badge/layout';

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

		it(`${f}: lines do not overlap vertically and none touches the badge`, () => {
			const l = shareLayout(f);
			const sorted = [...l.lines].sort((a, b) => a.y - b.y);
			for (let i = 1; i < sorted.length; i++) if (sorted[i].y !== sorted[i - 1].y) expect(sorted[i].y - sorted[i].size).toBeGreaterThanOrEqual(sorted[i - 1].y);
			const eyebrow = l.lines.find((x) => x.key === 'eyebrow')!;
			const genre = l.lines.find((x) => x.key === 'genre')!;
			expect(genre.y - genre.size).toBeGreaterThanOrEqual(l.badge.y + l.badge.size);
			expect(eyebrow.y).toBeLessThanOrEqual(l.badge.y);
		});

		it(`${f}: has genre, stat, styles, user, attribution and footer lines`, () => {
			const keys = shareLayout(f).lines.map((x) => x.key);
			for (const k of ['eyebrow', 'genre', 'stat', 'styles', 'user', 'attribution', 'footer']) expect(keys).toContain(k);
		});

		it(`${f}: attribution sits right above the footer, in muted mono`, () => {
			const l = shareLayout(f);
			const a = l.lines.find((x) => x.key === 'attribution')!;
			const foot = l.lines.find((x) => x.key === 'footer')!;
			expect(a.font).toBe('mono');
			expect(a.color).toBe('muted');
			expect(a.y).toBeLessThan(foot.y);
			expect(foot.y - a.y).toBeLessThan(120);
			const genre = l.lines.find((x) => x.key === 'genre')!;
			expect(a.size).toBeLessThan(genre.size);
		});
	}
});
