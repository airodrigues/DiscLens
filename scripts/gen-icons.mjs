// Renders the DiscLens logo (see src/lib/components/Logo.svelte) to the PNG/SVG icons under static/icons.
// Uses the Playwright Chromium that is already installed for the e2e suite: no image dependency.
// Run: node scripts/gen-icons.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'static', 'icons');
const BG = '#0D0D0C';
const INK = '#F1EDE4';
const ACCENT = '#FFC83D';

/** Logo geometry in a 28x28 box: rings r 12.5 and 8, centre r 3.5. `radius` is the outer ring's size in a 100-unit canvas. */
function svg(radius, { rounded = false } = {}) {
	const k = radius / 13.25; // outer radius incl. half the stroke -> requested radius
	const stroke = 1.5 * k;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
<rect width="100" height="100" fill="${BG}"${rounded ? ' rx="22"' : ''}/>
<g fill="none" stroke="${INK}" stroke-width="${stroke}">
<circle cx="50" cy="50" r="${12.5 * k}"/>
<circle cx="50" cy="50" r="${8 * k}"/>
</g>
<circle cx="50" cy="50" r="${3.5 * k}" fill="${ACCENT}"/>
</svg>
`;
}

// "any" icons: artwork fills most of the square. Maskable: artwork inside the central 80% (radius 40 of 100).
const any = svg(42);
const maskable = svg(36);

await mkdir(out, { recursive: true });
await writeFile(join(out, 'favicon.svg'), svg(46, { rounded: true }));

const browser = await chromium.launch();
try {
	const targets = [
		['icon-192.png', 192, any],
		['icon-512.png', 512, any],
		['icon-maskable-512.png', 512, maskable],
		['apple-touch-icon.png', 180, any]
	];
	for (const [name, size, markup] of targets) {
		const page = await browser.newPage({ viewport: { width: size, height: size } });
		await page.setContent(
			`<html><body style="margin:0;background:${BG}"><div style="width:${size}px;height:${size}px">${markup.replace(
				'width="100" height="100"',
				`width="${size}" height="${size}"`
			)}</div></body></html>`
		);
		await page.screenshot({ path: join(out, name), clip: { x: 0, y: 0, width: size, height: size } });
		await page.close();
		console.log('wrote', name);
	}
} finally {
	await browser.close();
}
