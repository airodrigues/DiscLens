<script lang="ts">
	import { ChevronLeft } from 'lucide-svelte';
	import Badge from '#lib/components/Badge.svelte';
	import BadgeShare from '#lib/components/BadgeShare.svelte';
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import { collectionUrl } from '#lib/discogs-links.js';
	import { intlLocale } from '#lib/format.js';
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';

	let { data } = $props();

	const badge = $derived(data.badge);
</script>

<svelte:head><title>{m.badge_title()} · DiscLens</title></svelte:head>

<div class="flex max-w-[520px] flex-col gap-[18px]">
	<div class="flex items-center gap-2.5">
		<a
			href={href('/dashboard')}
			aria-label={m.badge_back()}
			class="-ml-3 inline-flex h-11 w-11 items-center justify-center text-ink"
		>
			<ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
		</a>
		<h1 class="m-0 text-[32px] font-extrabold tracking-[-0.03em]">{m.badge_title()}</h1>
	</div>
	<p class="m-0 text-[14px] leading-normal text-muted">{m.badge_intro()}</p>

	{#if badge}
		<div class="flex items-center gap-4 border-t border-line pt-[18px]">
			<Badge genre={badge.genre} size={120} />
			<div class="min-w-0">
				<div data-testid="badge-genre" class="text-[32px] leading-none font-extrabold tracking-[-0.03em] [overflow-wrap:anywhere]">
					{badge.genre}
				</div>
				<div data-testid="badge-summary" class="mt-2 text-[14px]">
					{m.badge_summary({
						percent: badge.percent,
						total: badge.total.toLocaleString(intlLocale())
					})}
				</div>
				{#if badge.styles.length > 0}
					<div class="mt-1 font-mono text-[12px] text-muted">{badge.styles.join(' · ')}</div>
				{/if}
			</div>
		</div>
		<div data-testid="badge-share"><BadgeShare {badge} username={data.user?.username ?? ''} /></div>
		<DiscogsAttribution href={collectionUrl(data.user?.username ?? '')} class="self-start" />
	{:else}
		<p data-testid="badge-none" class="m-0 border-t border-line pt-[18px] text-[15px] leading-normal">
			{m.badge_none()}
		</p>
	{/if}
</div>
