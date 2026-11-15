// Renders the Open Graph image (1200x630) to static/og/disclens-og.png: dark background, three genre badges
// (Latin, Rock, Jazz, drawn as in docs/design/mockups/selo/Selo.dc.html), the DiscLens logo, the name
// "DiscLens for Discogs" and the tagline. Fonts come from the @fontsource packages the app already serves.
// Uses the Playwright Chromium installed for the e2e suite. Run: npm run og:gen
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'static', 'og');
const BG = '#1C1B19';
const INK = '#F1EDE4';
const MUTED = '#A39D92';
const ACCENT = '#FFC83D';

const C = (cx, cy, r) => `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`;
const BADGES = [
	['#BA7C30', [C(24, 23, 8), 'M 28 30 L 37 49', C(41, 22, 8), 'M 37 29 L 28 49', 'M 20 21 l 2 2 M 24 18 l 2 2 M 39 19 l 2 2 M 43 23 l 2 2']],
	['#D9603F', ['M 36 14 L 22 35 L 31 35 L 27 50 L 43 28 L 34 28 Z']],
	['#6F7FE6', ['M 38 14 L 38 36 A 9 9 0 0 1 20 36 L 20 32', 'M 20 32 L 16 28', 'M 38 14 L 44 12', 'M 38 21 L 34 21 M 38 26 L 34 26 M 38 31 L 34 31', C(29, 37, 3)]]
];

function badge([color, paths], x, y, size) {
	const grooves = [91, 85, 79, 73, 67]
		.map((r) => `<circle cx="100" cy="100" r="${r}" fill="none" stroke="#2A2926" stroke-width="1"/>`)
		.join('');
	return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 200 200">
<circle cx="100" cy="100" r="98" fill="#121110"/>${grooves}
<path d="M 34 70 A 72 72 0 0 1 70 34" fill="none" stroke="${INK}" stroke-opacity="0.07" stroke-width="10" stroke-linecap="round"/>
<circle cx="100" cy="100" r="58" fill="${color}"/>
<g transform="translate(100 100) scale(1.5) translate(-32 -32)" fill="none" stroke="${BG}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
${paths.map((d) => `<path d="${d}"/>`).join('')}</g></svg>`;
}

const font = async (pkg, file) =>
	`data:font/woff2;base64,${(await readFile(join(root, 'node_modules', '@fontsource', pkg, 'files', file))).toString('base64')}`;
const archivo800 = await font('archivo', 'archivo-latin-800-normal.woff2');
const archivo400 = await font('archivo', 'archivo-latin-400-normal.woff2');

// Logo geometry from Logo.svelte (28x28 box), scaled by 2.
const logo = `<svg x="80" y="86" width="56" height="56" viewBox="0 0 28 28" fill="none" stroke="${INK}" stroke-width="1.5">
<circle cx="14" cy="14" r="12.5"/><circle cx="14" cy="14" r="8"/><circle cx="14" cy="14" r="3.5" fill="${ACCENT}" stroke="none"/></svg>`;

// Staggered trio of 250 px badges on the right half.
const SIZE = 250;
const POS = [
	[640, 70],
	[860, 250],
	[640, 330]
];

const htmlFor = (tagline) => `<html><head><style>
@font-face{font-family:Archivo;font-weight:800;src:url(${archivo800})}
@font-face{font-family:Archivo;font-weight:400;src:url(${archivo400})}
body{margin:0;background:${BG}}
svg text{font-family:Archivo,sans-serif}
</style></head><body>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="${BG}"/>
${logo}
<text x="152" y="128" fill="${INK}" font-size="34" font-weight="800" letter-spacing="-0.6">DiscLens</text>
<text x="80" y="296" fill="${INK}" font-size="92" font-weight="800" letter-spacing="-3">DiscLens</text>
<text x="80" y="388" fill="${INK}" font-size="60" font-weight="800" letter-spacing="-1.5">for Discogs</text>
<text x="80" y="470" fill="${MUTED}" font-size="40" font-weight="400">${tagline}</text>
<rect x="80" y="520" width="72" height="4" fill="${ACCENT}"/>
${BADGES.map((b, i) => badge(b, POS[i][0], POS[i][1], SIZE)).join('\n')}
</svg></body></html>`;

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
	for (const [file, tagline] of [
		['disclens-og.png', 'Enxergue sua coleção.'],
		['disclens-og-en.png', 'See your collection.']
	]) {
		await page.setContent(htmlFor(tagline));
		await page.evaluate(() => document.fonts.ready);
		await page.screenshot({ path: join(out, file), clip: { x: 0, y: 0, width: 1200, height: 630 } });
		console.log(`wrote ${file}`);
	}
} finally {
	await browser.close();
}
