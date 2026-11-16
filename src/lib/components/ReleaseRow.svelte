<script lang="ts">
	import { ExternalLink } from 'lucide-svelte';
	import { releaseUrl } from '#lib/discogs-links.js';
	import { formatPrice } from '#lib/format.js';
	import { isFresh } from '#lib/freshness.js';
	import { clock } from '#lib/now.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { MatchStatus } from '#lib/match.js';
	import type { ReleaseSummary } from '#lib/types.js';
	import CoverMark from './CoverMark.svelte';
	import CoverThumb from './CoverThumb.svelte';
	import StatusBanner from './StatusBanner.svelte';

	let {
		release,
		price,
		numForSale,
		priceCheckedAt,
		currency = 'USD',
		badge,
		tag,
		discogsLink = true,
		coverMark = false
	}: {
		release: ReleaseSummary;
		/** undefined hides the price column; null shows a dash (not looked up yet). */
		price?: number | null;
		numForSale?: number | null;
		/** When the price was last checked; a price that is not fresh (6 h) shows "updating…" instead of a number. undefined = always shown (a live price). */
		priceCheckedAt?: string | null;
		currency?: string;
		badge?: MatchStatus;
		/** Short outlined accent tag under the title, e.g. why a record is a deal. */
		tag?: string;
		/** False where the whole row is already a button (a link inside it would be invalid). */
		discogsLink?: boolean;
		/** Overlays a check (have) or heart (want) seal on the cover when `badge` is set; the text tag stays. */
		coverMark?: boolean;
	} = $props();

	const meta = $derived(
		[release.artist, release.year, release.format === 'Other' ? null : release.format]
			.filter((part) => part !== null && part !== '')
			.join(' · ')
	);
	const showPrice = $derived(price !== undefined);
	const stale = $derived(priceCheckedAt !== undefined && !isFresh(priceCheckedAt, clock.now));
</script>

<div
	class="grid min-h-[76px] grid-cols-[52px_minmax(0,1fr)_auto_auto] items-center gap-x-3.5 border-b border-line py-3 sm:gap-x-4"
>
	{#if coverMark && badge && badge !== 'none'}
		<div class="relative size-[52px]">
			<CoverThumb src={release.thumb} size={52} seed={release.id} />
			<CoverMark status={badge} />
		</div>
	{:else}
		<CoverThumb src={release.thumb} size={52} seed={release.id} />
	{/if}
	<div class="min-w-0">
		<div class="line-clamp-2 text-[16px] leading-[1.25] font-semibold [overflow-wrap:anywhere]">
			{release.title}
		</div>
		{#if meta}
			<div class="mt-0.5 truncate text-[14px] text-muted">{meta}</div>
		{/if}
		{#if tag && !stale}
			<span class="mt-1.5 inline-block border border-accent px-2 py-1 font-mono text-[12px] text-accent">
				{tag}
			</span>
		{/if}
		{#if badge && badge !== 'none'}
			<div class="mt-1.5"><StatusBanner status={badge} compact /></div>
		{/if}
	</div>
	{#if showPrice}
		<div class="min-w-[64px] text-right font-mono">
			{#if stale}
				<span data-testid="price-updating" class="text-[13px] text-muted">{m.fresh_updating()}</span>
			{:else if price === null || price === undefined}
				<span class="text-[15px]" aria-hidden="true">—</span><span class="sr-only">{m.want_no_price()}</span>
			{:else}
				<span class="text-[15px]">{formatPrice(price, currency)}</span>
			{/if}
			{#if !stale && numForSale !== null && numForSale !== undefined}
				<div class="mt-0.5 text-[12px] text-muted">{m.want_for_sale({ count: numForSale })}</div>
			{/if}
		</div>
	{/if}
	{#if discogsLink}
		<a
			href={releaseUrl(release.id)}
			target="_blank"
			rel="noopener"
			aria-label={m.view_on_discogs()}
			title={m.view_on_discogs()}
			class="-mr-2 inline-flex h-11 w-11 items-center justify-center text-muted hover:text-ink"
		>
			<ExternalLink size={18} aria-hidden="true" />
		</a>
	{/if}
</div>
