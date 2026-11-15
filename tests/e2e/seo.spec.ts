import { expect, test } from '@playwright/test';

const ORIGIN = 'https://toolcraftweb.com';
const BASE = 'http://localhost:4173';

const COPY = {
	pt: {
		path: '/disclens',
		title: 'DiscLens for Discogs — painel, mapa e garimpo da sua coleção de discos',
		description:
			'Conecte sua coleção do Discogs e veja décadas, gêneros e países de prensagem, consulte discos na loja sem internet e acompanhe quedas de preço da wantlist.',
		canonical: `${ORIGIN}/disclens/`,
		locale: 'pt_BR',
		h1: 'Enxergue sua coleção.',
		faq: ['O DiscLens é do Discogs?', 'É grátis?', 'Altera minha conta do Discogs?', 'Funciona sem internet?']
	},
	en: {
		path: '/disclens/en',
		title: 'DiscLens for Discogs — dashboard, map and digging for your record collection',
		description:
			'Connect your Discogs collection to see decades, genres and pressing countries, check records in the shop even offline, and track wantlist price drops.',
		canonical: `${ORIGIN}/disclens/en`,
		locale: 'en_US',
		h1: 'See your collection.',
		faq: ['Is DiscLens made by Discogs?', 'Is it free?', 'Does it change my Discogs account?', 'Does it work offline?']
	}
} as const;

test.beforeEach(async ({ context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: BASE }]);
});

for (const [lang, c] of Object.entries(COPY)) {
	test.describe(`landing SEO (${lang})`, () => {
		test('head metadata', async ({ page, request }) => {
			expect((await page.goto(c.path))?.status()).toBe(200);
			await expect(page).toHaveTitle(c.title);
			const meta = (sel: string) => page.locator(sel).first().getAttribute('content');
			expect(await meta('meta[name="description"]')).toBe(c.description);
			expect(c.description.length).toBeLessThanOrEqual(160);
			await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', c.canonical);
			const alts = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((els) =>
				els.map((e) => [e.getAttribute('hreflang'), e.getAttribute('href')])
			);
			expect(alts).toEqual(
				expect.arrayContaining([
					['pt-BR', `${ORIGIN}/disclens/`],
					['en', `${ORIGIN}/disclens/en`],
					['x-default', `${ORIGIN}/disclens/`]
				])
			);
			expect(alts).toHaveLength(3);
			expect(await meta('meta[property="og:title"]')).toBe(c.title);
			expect(await meta('meta[property="og:description"]')).toBe(c.description);
			expect(await meta('meta[property="og:url"]')).toBe(c.canonical);
			expect(await meta('meta[property="og:locale"]')).toBe(c.locale);
			expect(await meta('meta[property="og:type"]')).toBe('website');
			expect(await meta('meta[name="twitter:card"]')).toBe('summary_large_image');
			const image = await meta('meta[property="og:image"]');
			expect(image).toBe(`${ORIGIN}/disclens/og/${lang === 'en' ? 'disclens-og-en' : 'disclens-og'}.png`);
			const res = await request.get(new URL(new URL(image!).pathname, BASE).toString());
			expect(res.status()).toBe(200);
			expect(res.headers()['content-type']).toContain('image/png');
		});

		test('server HTML already carries the localized head (crawlers do not run scripts)', async ({ request }) => {
			const html = await (await request.get(c.path.endsWith('/en') ? c.path : `${c.path}/`, { headers: { cookie: 'dl_dev_user=0', 'accept-language': 'pt-BR' } })).text();
			expect(html).toContain(`<title>${c.title}</title>`);
			// The visible h1 (plain m.*() call, request-locale dependent) and FAQ must be in the right language in the raw HTML, not only the JSON-LD.
			expect(html).toMatch(new RegExp(`<h1[^>]*>\\s*${c.h1}\\s*</h1>`));
			expect(html).toContain(`>${c.faq[0]}</dt>`);
			expect(html).toContain(`<link rel="canonical" href="${c.canonical}"`);
		});

		test('JSON-LD', async ({ page }) => {
			await page.goto(c.path);
			const blocks = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((t) => JSON.parse(t));
			const app = blocks.find((b) => b['@type'] === 'WebApplication');
			const faq = blocks.find((b) => b['@type'] === 'FAQPage');
			expect(app).toMatchObject({
				name: 'DiscLens for Discogs',
				applicationCategory: 'MusicApplication',
				operatingSystem: 'Web'
			});
			expect(Number(app.offers.price)).toBe(0);
			expect(faq.mainEntity).toHaveLength(4);
			expect(faq.mainEntity.map((q: { name: string }) => q.name)).toEqual(c.faq);
		});

		test('FAQ answers are visible and layout fits 390 px', async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await page.goto(c.path);
			const faq = page.getByTestId('landing-faq');
			for (const q of c.faq) {
				await expect(faq.getByText(q, { exact: true })).toBeVisible();
			}
			const items = faq.locator('dd, [data-faq-answer]');
			expect(await items.count()).toBe(4);
			for (let i = 0; i < 4; i++) {
				await expect(items.nth(i)).toBeVisible();
				expect(((await items.nth(i).textContent()) ?? '').trim().length).toBeGreaterThan(2);
			}
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow).toBeLessThanOrEqual(0);
		});
	});
}

test('logged-in pages are noindex', async ({ page, context }) => {
	await context.clearCookies();
	await context.addCookies([{ name: 'dl_dev_user', value: '1', url: BASE }]);
	await page.goto('/disclens/dashboard');
	await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
});

test.describe('locale redirect only for real browser navigations', () => {
	const hdr = { cookie: 'dl_dev_user=0', 'accept-language': 'en-US,en;q=0.9' };
	test('a crawler (no Sec-Fetch headers) with Accept-Language en gets the pt page, Vary set', async ({ request }) => {
		const res = await request.get('/disclens/', { headers: hdr, maxRedirects: 0 });
		expect(res.status()).toBe(200);
		expect(res.headers()['vary']).toContain('Accept-Language');
		expect(await res.text()).toContain('Enxergue sua coleção.');
	});
	test('a browser navigation with Accept-Language en is redirected to /en', async ({ request }) => {
		const res = await request.get('/disclens/', {
			headers: { ...hdr, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
			maxRedirects: 0
		});
		expect(res.status()).toBe(307);
		expect(res.headers()['location']).toContain('/disclens/en');
	});
	test('the en page uses the English OG image', async ({ page }) => {
		await page.goto('/disclens/en');
		for (const sel of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
			expect(await page.locator(sel).first().getAttribute('content')).toBe(`${ORIGIN}/disclens/og/disclens-og-en.png`);
		}
	});
});
