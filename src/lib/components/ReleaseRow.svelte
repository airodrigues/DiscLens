<script lang="ts">
	import { Heart } from 'lucide-svelte';
	import { formatPrice } from '#lib/format.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { ReleaseSummary } from '#lib/types.js';
	import CoverThumb from './CoverThumb.svelte';
	import StatusBanner from './StatusBanner.svelte';

	let {
		release,
		price,
		numForSale,
		currency = 'USD',
		badge,
		tag
	}: {
		release: ReleaseSummary;
		/** undefined hides the price column; null shows a dash (not looked up yet). */
		price?: number | null;
		numForSale?: number | null;
		currency?: string;
		badge?: 'want' | 'have' | 'have-other';
		/** Short outlined accent tag under the title, e.g. why a record is a deal. */
		tag?: string;
	} = $props();

	const meta = $derived(
		[release.artist, release.year, release.format === 'Other' ? null : release.format]
			.filter((part) => part !== null && part !== '')
			.join(' · ')
	);
	const showPrice = $derived(price !== undefined);
</script>

<div
	class="grid min-h-[76px] grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-b border-line py-3 sm:gap-x-4"
>
	<CoverThumb src={release.thumb} size={52} seed={release.id} />
	<div class="min-w-0">
		<div class="line-clamp-2 text-[16px] leading-[1.25] font-semibold [overflow-wrap:anywhere]">
			{release.title}
		</div>
		{#if meta}
			<div class="mt-0.5 truncate text-[14px] text-muted">{meta}</div>
		{/if}
		{#if tag}
			<span class="mt-1.5 inline-block border border-accent px-2 py-1 font-mono text-[12px] text-accent">
				{tag}
			</span>
		{/if}
		{#if badge === 'want'}
			<span
				class="mt-1.5 inline-flex items-center gap-1.5 border border-accent px-2 py-1 font-mono text-[12px] text-accent"
			>
				<Heart size={12} fill="currentColor" aria-hidden="true" />
				{m.status_want()}
			</span>
		{:else if badge}
			<div class="mt-1.5"><StatusBanner status={badge} /></div>
		{/if}
	</div>
	{#if showPrice}
		<div class="min-w-[64px] text-right font-mono">
			{#if price === null || price === undefined}
				<span class="text-[15px]" aria-label={m.want_no_price()}>—</span>
			{:else}
				<span class="text-[15px]">{formatPrice(price, currency)}</span>
			{/if}
			{#if numForSale !== null && numForSale !== undefined}
				<div class="mt-0.5 text-[12px] text-muted">{m.want_for_sale({ count: numForSale })}</div>
			{/if}
		</div>
	{/if}
</div>
