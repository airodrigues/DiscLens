<script lang="ts">
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { href } from '#lib/i18n.js';
	import { getLocale, localizeHref, setLocale, locales } from '#lib/paraglide/runtime.js';

	function switchTo(event: MouseEvent, locale: (typeof locales)[number]) {
		event.preventDefault();
		setLocale(locale);
	}
</script>

<svelte:head><title>DiscLens</title></svelte:head>

<main class="mx-auto flex min-h-screen max-w-[640px] flex-col justify-center gap-8 px-5 py-10">
	<div class="flex items-center gap-2.5">
		<Logo />
		<span class="text-[20px] font-extrabold tracking-[-0.02em]">DiscLens</span>
	</div>
	<h1 class="m-0 text-[40px] leading-none font-extrabold tracking-[-0.03em] lg:text-[56px]">
		DiscLens
	</h1>
	<p class="m-0 max-w-prose text-[18px] text-muted">{m.landing_tagline()}</p>
	<div>
		<Button variant="primary" href={href('/auth/login')}>{m.landing_login()}</Button>
	</div>
	<nav aria-label={m.language()} class="flex gap-2 border-t border-line pt-4 font-mono text-[12px]">
		{#each locales as locale (locale)}
			<a
				href={localizeHref(page.url.pathname, { locale })}
				hreflang={locale}
				aria-current={getLocale() === locale ? 'true' : undefined}
				onclick={(e) => switchTo(e, locale)}
				class="flex min-h-11 min-w-11 items-center justify-center uppercase no-underline {getLocale() ===
				locale
					? 'text-accent'
					: 'text-ink'}"
			>
				{locale}
			</a>
		{/each}
	</nav>
</main>
