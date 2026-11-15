import { genreArt } from '#lib/badge/genres.js';
import { shareLayout, type ShareFormat, type ShareLine, type ShareText } from '#lib/badge/layout.js';
import type { Badge } from '#lib/types.js';

const FAMILY = { sans: 'Archivo', mono: "'IBM Plex Mono'" } as const;
const COLOR = { ink: '#F1EDE4', muted: '#A39D92' } as const;
const fontOf = (l: ShareLine, size = l.size) =>
	`${l.weight} ${size}px ${FAMILY[l.font]}, ${l.font === 'sans' ? 'sans-serif' : 'monospace'}`;

/** Draws the badge (same geometry as Badge.svelte, viewBox 200) into the box. */
function drawDisc(ctx: CanvasRenderingContext2D, genre: string, x: number, y: number, size: number) {
	const art = genreArt(genre);
	ctx.save();
	ctx.translate(x, y);
	ctx.scale(size / 200, size / 200);
	ctx.fillStyle = '#121110';
	ctx.beginPath();
	ctx.arc(100, 100, 98, 0, Math.PI * 2);
	ctx.fill();
	ctx.strokeStyle = '#2A2926';
	ctx.lineWidth = 1;
	for (const r of [91, 85, 79, 73, 67]) {
		ctx.beginPath();
		ctx.arc(100, 100, r, 0, Math.PI * 2);
		ctx.stroke();
	}
	ctx.strokeStyle = 'rgba(241, 237, 228, 0.07)';
	ctx.lineWidth = 10;
	ctx.lineCap = 'round';
	ctx.stroke(new Path2D('M 34 70 A 72 72 0 0 1 70 34'));
	ctx.fillStyle = art.color;
	ctx.beginPath();
	ctx.arc(100, 100, 58, 0, Math.PI * 2);
	ctx.fill();
	ctx.translate(100, 100);
	ctx.scale(1.5, 1.5);
	ctx.translate(-32, -32);
	ctx.strokeStyle = '#1C1B19';
	ctx.lineWidth = 3;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	for (const d of art.paths) ctx.stroke(new Path2D(d));
	ctx.restore();
}

/** Loads the exact faces drawn, with the text itself so the right unicode-range subset is fetched. */
async function loadFonts(lines: Array<{ line: ShareLine; text: string }>) {
	await Promise.all(lines.map(({ line, text }) => document.fonts.load(fontOf(line, 20), text).catch(() => [])));
}

export async function renderBadgeImage(opts: { badge: Badge; text: ShareText; format: ShareFormat }): Promise<Blob> {
	const { badge, text, format } = opts;
	const layout = shareLayout(format);
	const drawn = layout.lines
		.map((line) => ({ line, text: text[line.key] }))
		.filter((x): x is { line: ShareLine; text: string } => !!x.text);
	await loadFonts(drawn);

	const canvas = document.createElement('canvas');
	canvas.width = layout.width;
	canvas.height = layout.height;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('canvas_unavailable');

	ctx.fillStyle = '#1C1B19';
	ctx.fillRect(0, 0, layout.width, layout.height);
	ctx.fillStyle = genreArt(badge.genre).color;
	ctx.fillRect(0, 0, layout.width, layout.topBar);
	drawDisc(ctx, badge.genre, layout.badge.x, layout.badge.y, layout.badge.size);
	if (layout.rule) {
		const r = layout.rule;
		ctx.fillRect(r.x, r.y, r.w, r.h);
	}

	const fullWidth = layout.width - 2 * layout.margin;
	ctx.textBaseline = 'alphabetic';
	for (const { line, text: value } of drawn) {
		const spacing = (s: number) => (line.key === 'genre' ? -0.03 * s : line.key === 'eyebrow' ? 0.1 * s : 0);
		const set = (s: number) => {
			ctx.font = fontOf(line, s);
			if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = `${spacing(s)}px`;
		};
		const maxWidth = line.maxWidth ?? fullWidth;
		const content = line.key === 'eyebrow' ? value.toUpperCase() : value;
		let size = line.size;
		set(size);
		const w = ctx.measureText(content).width;
		if (w > maxWidth) {
			size = Math.floor((size * maxWidth) / w);
			set(size);
		}
		ctx.fillStyle = COLOR[line.color];
		ctx.textAlign = line.align;
		ctx.fillText(content, line.x, line.y);
	}

	return new Promise((resolve, reject) =>
		canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode_failed'))), 'image/png')
	);
}
