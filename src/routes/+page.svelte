<script lang="ts">
	import DiscogsNotice from '#lib/components/DiscogsNotice.svelte';
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Seo from '#lib/components/Seo.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { resolve } from '$app/paths';
	import { cleanCode } from '#lib/device-code.js';
	import { href, switchLocale } from '#lib/i18n.js';
	import { getLocale, localizeHref, locales } from '#lib/paraglide/runtime.js';

	function switchTo(event: MouseEvent, locale: (typeof locales)[number]) {
		event.preventDefault();
		switchLocale(locale);
	}

	let codeOpen = $state(false);
	let code = $state('');
	let codeBusy = $state(false);
	let codeError = $state<string | null>(null);

	async function redeem(event: SubmitEvent) {
		event.preventDefault();
		codeBusy = true;
		codeError = null;
		try {
			const res = await fetch(resolve('/api/device/redeem'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ code })
			});
			if (res.ok) {
				window.location.assign(href('/dashboard'));
				return;
			}
			codeError = res.status === 429 ? m.landing_code_rate_limited() : res.status === 400 ? m.landing_code_invalid() : m.landing_code_error();
		} catch {
			codeError = m.landing_code_error();
		}
		codeBusy = false;
	}

	const authNotice = $derived(
		page.url.searchParams.get('auth') === 'error'
			? m.auth_error()
			: page.url.searchParams.get('auth') === 'expired'
				? m.auth_expired()
				: null
	);

	// Same source as Seo.svelte (explicit locale), so the visible text and the JSON-LD cannot diverge.
	const locale = $derived(getLocale());
	const features = $derived([
		{ title: m.landing_f1_title({}, { locale }), body: m.landing_f1_body({}, { locale }) },
		{ title: m.landing_f2_title({}, { locale }), body: m.landing_f2_body({}, { locale }) },
		{ title: m.landing_f3_title({}, { locale }), body: m.landing_f3_body({}, { locale }) },
		{ title: m.landing_f4_title({}, { locale }), body: m.landing_f4_body({}, { locale }) },
		{ title: m.landing_f5_title({}, { locale }), body: m.landing_f5_body({}, { locale }) }
	]);
	const faq = $derived([
		{ q: m.faq_q1({}, { locale }), a: m.faq_a1({}, { locale }) },
		{ q: m.faq_q2({}, { locale }), a: m.faq_a2({}, { locale }) },
		{ q: m.faq_q3({}, { locale }), a: m.faq_a3({}, { locale }) },
		{ q: m.faq_q4({}, { locale }), a: m.faq_a4({}, { locale }) }
	]);
</script>

<Seo />

<main class="mx-auto flex min-h-screen w-full max-w-[720px] flex-col justify-center gap-10 pr-[max(20px,env(safe-area-inset-right))] pl-[max(20px,env(safe-area-inset-left))] py-10 lg:py-16">
	<div class="flex items-center gap-2.5">
		<Logo />
		<span class="text-[20px] font-extrabold tracking-[-0.02em]">DiscLens</span>
	</div>
	<h1 class="m-0 text-[40px] leading-none font-extrabold tracking-[-0.03em] lg:text-[64px]">
		{m.landing_title()}
	</h1>
	<p class="m-0 max-w-[56ch] text-[18px] leading-normal text-muted">{m.landing_lead()}</p>
	<div class="flex flex-col items-start gap-3">
		{#if authNotice}
			<p role="alert" data-testid="auth-notice" class="m-0 border-l-2 border-accent pl-3 text-[15px]">{authNotice}</p>
		{/if}
		<Button variant="primary" href={href('/auth/login')}>{m.landing_login()}</Button>
		<p class="m-0 font-mono text-[12px] leading-normal text-muted">{m.landing_readonly()}</p>
		{#if !codeOpen}
			<button
				type="button"
				data-testid="have-code"
				onclick={() => (codeOpen = true)}
				class="inline-flex min-h-11 cursor-pointer items-center border-0 bg-transparent p-0 font-sans text-[15px] text-ink underline underline-offset-4"
				>{m.landing_have_code()}</button
			>
		{:else}
			<form data-testid="code-form" onsubmit={redeem} class="flex flex-col items-start gap-3 border-t border-line pt-4">
				<label for="device-code" class="font-mono text-[12px] text-muted">{m.landing_code_label()}</label>
				<div class="flex flex-wrap items-center gap-3">
					<input
						id="device-code"
						name="code"
						type="text"
						inputmode="numeric"
						pattern={'[0-9]{6}'}
						autocomplete="one-time-code"
						required
						value={code}
						oninput={(e) => {
							// Paste or typing: digits only, six at most (the field itself is rewritten, the state may not change).
							code = cleanCode(e.currentTarget.value);
							e.currentTarget.value = code;
						}}
						class="min-h-12 w-[10.5rem] rounded-[2px] border border-ink bg-transparent px-3 font-mono text-[22px] tracking-[0.3em] text-ink"
					/>
					<Button variant="primary" type="submit" disabled={codeBusy || code.length !== 6}>{m.landing_code_submit()}</Button>
				</div>
				{#if codeError}
					<p role="alert" data-testid="code-error" class="m-0 border-l-2 border-accent pl-3 text-[15px]">{codeError}</p>
				{/if}
			</form>
		{/if}
	</div>
	<ol data-testid="landing-features" class="m-0 flex list-none flex-col border-t border-line p-0">
		{#each features as feature, i (i)}
			<li class="grid grid-cols-[auto_1fr] gap-x-5 border-b border-line py-5">
				<span class="font-mono text-[12px] leading-[1.7] text-muted">0{i + 1}</span>
				<div class="flex flex-col gap-1">
					<h2 class="m-0 text-[16px] font-semibold">{feature.title}</h2>
					<p class="m-0 text-[15px] leading-normal text-muted">{feature.body}</p>
				</div>
			</li>
		{/each}
	</ol>
	<section data-testid="landing-faq" class="flex flex-col gap-4">
		<h2 class="m-0 text-[24px] font-extrabold tracking-[-0.02em]">{m.faq_title()}</h2>
		<dl class="m-0 flex flex-col border-t border-line">
			{#each faq as item (item.q)}
				<div class="flex flex-col gap-1 border-b border-line py-4">
					<dt class="text-[16px] font-semibold">{item.q}</dt>
					<dd class="m-0 text-[15px] leading-normal text-muted">{item.a}</dd>
				</div>
			{/each}
		</dl>
	</section>
	<footer class="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
		<nav aria-label={m.language()} class="flex gap-2 font-mono text-[12px]">
			{#each locales as locale (locale)}
				<a
					href={localizeHref(page.url.pathname, { locale })}
					hreflang={locale}
					aria-current={getLocale() === locale ? 'true' : undefined}
					onclick={(e) => switchTo(e, locale)}
					class="flex min-h-11 min-w-11 items-center justify-center uppercase {getLocale() ===
					locale
						? 'text-accent underline underline-offset-4'
						: 'text-ink no-underline'}"
				>
					{locale}
				</a>
			{/each}
		</nav>
	</footer>
	<DiscogsNotice class="border-t border-line pt-4" />
</main>
