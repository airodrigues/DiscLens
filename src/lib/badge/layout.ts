// Pixel layout of the share images, scaled from docs/design/mockups/selo/Compartilhar.dc.html (x2.5 for the square,
// x3 for stories). y is the text baseline. Pure so it can be unit tested; image.ts draws it.
export type ShareFormat = 'square' | 'stories';

export interface ShareText {
	eyebrow: string;
	genre: string;
	stat: string;
	styles: string;
	user: string | null;
	attribution: string;
	/** The app name, always the largest line among the credits. */
	brand: string;
	/** The address only. */
	footer: string;
}

export interface ShareLine {
	key: keyof ShareText;
	x: number;
	y: number;
	size: number;
	font: 'sans' | 'mono';
	weight: number;
	align: 'left' | 'center' | 'right';
	color: 'ink' | 'muted';
	/** Text wider than this is shrunk to fit (default: width - 2 * margin). */
	maxWidth?: number;
}

export interface ShareLayout {
	width: number;
	height: number;
	badge: { x: number; y: number; size: number };
	topBar: number;
	/** Horizontal margin; text wider than width - 2 * margin is shrunk to fit. */
	margin: number;
	/** The short accent rule under the genre (stories only). */
	rule: { x: number; y: number; w: number; h: number } | null;
	lines: ShareLine[];
}

const line = (
	key: keyof ShareText,
	x: number,
	y: number,
	size: number,
	font: ShareLine['font'],
	weight: number,
	align: ShareLine['align'],
	color: ShareLine['color'],
	maxWidth?: number
): ShareLine => ({ key, x, y, size, font, weight, align, color, ...(maxWidth ? { maxWidth } : {}) });

export function shareLayout(format: ShareFormat): ShareLayout {
	if (format === 'square') {
		return {
			width: 1080,
			height: 1080,
			badge: { x: 327.5, y: 140, size: 425 },
			topBar: 10,
			margin: 70,
			rule: null,
			lines: [
				line('eyebrow', 70, 98, 25, 'mono', 400, 'left', 'muted'),
				line('genre', 540, 687, 115, 'sans', 800, 'center', 'ink'),
				line('stat', 540, 760, 38, 'sans', 400, 'center', 'ink'),
				line('styles', 540, 812, 28, 'mono', 400, 'center', 'muted'),
				line('attribution', 540, 960, 20, 'mono', 400, 'center', 'muted'),
				line('brand', 1010, 1008, 34, 'sans', 700, 'right', 'ink'),
				line('user', 70, 1040, 22, 'mono', 400, 'left', 'muted', 600),
				line('footer', 1010, 1040, 20, 'mono', 400, 'right', 'muted')
			]
		};
	}
	return {
		width: 1080,
		height: 1920,
		badge: { x: 195, y: 366, size: 690 },
		topBar: 12,
		margin: 84,
		rule: { x: 480, y: 1338, w: 120, h: 9 },
		lines: [
			line('eyebrow', 84, 148, 30, 'mono', 400, 'left', 'muted'),
			line('genre', 540, 1264, 162, 'sans', 800, 'center', 'ink'),
			line('stat', 540, 1430, 51, 'sans', 400, 'center', 'ink'),
			line('styles', 540, 1502, 36, 'mono', 400, 'center', 'muted'),
			line('attribution', 540, 1704, 26, 'mono', 400, 'center', 'muted'),
			line('user', 540, 1752, 30, 'mono', 400, 'center', 'muted'),
			line('brand', 540, 1818, 48, 'sans', 700, 'center', 'ink'),
			line('footer', 540, 1868, 28, 'mono', 400, 'center', 'muted')
		]
	};
}
