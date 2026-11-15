<script lang="ts">
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';

	const notFound = $derived(page.status === 404);
	const title = $derived(notFound ? m.error_not_found_title() : m.error_title());
</script>

<svelte:head><title>{title} · DiscLens</title></svelte:head>

<section class="mx-auto flex w-full max-w-[720px] flex-col justify-center gap-6 px-5 py-10">
	<p class="m-0 font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{page.status}</p>
	<h1 class="m-0 text-[32px] leading-none font-extrabold tracking-[-0.03em] lg:text-[56px]">{title}</h1>
	<p class="m-0 max-w-prose text-[16px] text-muted">{notFound ? m.error_not_found_body() : m.error_body()}</p>
	<div><Button variant="primary" href={href('/')}>{m.error_home()}</Button></div>
</section>
