<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { absoluteUrl, jsonLd } from '#lib/seo.js';
	import { basePath } from '#lib/i18n.js';

	// Locale passed explicitly on purpose: keeps the server HTML (which crawlers read) independent of ambient locale
	// state. Do not "simplify" it away.
	const locale = $derived(getLocale());
	const title = $derived(m.seo_title({}, { locale }));
	const description = $derived(m.seo_description({}, { locale }));
	const ptUrl = $derived(absoluteUrl(`${basePath()}/`));
	const enUrl = $derived(absoluteUrl(`${basePath()}/en`));
	const isEn = $derived(getLocale() === 'en');
	const canonical = $derived(isEn ? enUrl : ptUrl);
	const image = $derived(absoluteUrl(`${basePath()}/og/${isEn ? 'disclens-og-en' : 'disclens-og'}.png`));

	const webApp = $derived({
		'@context': 'https://schema.org',
		'@type': 'WebApplication',
		name: 'DiscLens for Discogs',
		url: canonical,
		description,
		applicationCategory: 'MusicApplication',
		operatingSystem: 'Web',
		inLanguage: isEn ? 'en' : 'pt-BR',
		offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }
	});
	const faq = $derived({
		'@context': 'https://schema.org',
		'@type': 'FAQPage',
		inLanguage: isEn ? 'en' : 'pt-BR',
		mainEntity: [
			[m.faq_q1({}, { locale }), m.faq_a1({}, { locale })],
			[m.faq_q2({}, { locale }), m.faq_a2({}, { locale })],
			[m.faq_q3({}, { locale }), m.faq_a3({}, { locale })],
			[m.faq_q4({}, { locale }), m.faq_a4({}, { locale })]
		].map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } }))
	});
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={canonical} />
	<link rel="alternate" hreflang="pt-BR" href={ptUrl} />
	<link rel="alternate" hreflang="en" href={enUrl} />
	<link rel="alternate" hreflang="x-default" href={ptUrl} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={canonical} />
	<meta property="og:image" content={image} />
	<meta property="og:locale" content={isEn ? 'en_US' : 'pt_BR'} />
	<meta property="og:type" content="website" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:image" content={image} />
	{@html `<script type="application/ld+json">${jsonLd(webApp)}</script>`}
	{@html `<script type="application/ld+json">${jsonLd(faq)}</script>`}
</svelte:head>
