import { expect, test } from '@playwright/test';

// Headless Chromium has no camera, and without a stream the overlay goes straight to the typing fallback and never
// imports the scanner library. A canvas stream stands in for the camera so the lazy import and the WASM load run.
test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 320;
		canvas.height = 240;
		const ctx = canvas.getContext('2d')!;
		setInterval(() => {
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, 320, 240);
			ctx.fillStyle = '#000';
			ctx.fillRect(40, 40, 30, 160);
		}, 50);
		const media = navigator.mediaDevices ?? ((navigator as any).mediaDevices = {});
		media.getUserMedia = async () => canvas.captureStream(15);
	});
});

test('the scanner library and its WASM are served from the app origin', async ({ page, baseURL }) => {
	const urls: string[] = [];
	page.on('request', (request) => urls.push(request.url()));
	const wasmResponse = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('.wasm'), { timeout: 20_000 });
	await page.goto('/disclens/dig');
	await expect(page.getByTestId('dig-input')).toBeVisible();
	await page.getByRole('button', { name: 'Ler código de barras com a câmera' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	// The WASM is fetched when the detector decodes its first frame.
	expect((await wasmResponse).status()).toBe(200);
	// Everything the scanner pulls in has finished loading before the list of requests is judged.
	await page.waitForLoadState('networkidle');
	const origin = new URL(baseURL!).origin;
	const external = urls.filter((u) => !u.startsWith('data:') && !u.startsWith('blob:') && new URL(u).origin !== origin);
	expect(external).toEqual([]);
	const wasm = urls.map((u) => new URL(u).pathname).filter((p) => p.endsWith('.wasm'));
	expect(wasm.length).toBeGreaterThan(0);
	for (const path of wasm) expect(path.startsWith('/disclens/')).toBe(true);
});
