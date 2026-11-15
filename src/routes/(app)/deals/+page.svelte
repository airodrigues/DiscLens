<script lang="ts">
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';
	import { reasonLabel } from '#lib/deal-label.js';
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import { wantlistUrl } from '#lib/discogs-links.js';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import PageHeading from '#lib/components/PageHeading.svelte';
	import ReleaseRow from '#lib/components/ReleaseRow.svelte';

	let { data } = $props();
	const count = $derived(data.view === 'collecting' ? data.wantCount : data.deals.length);
</script>

<svelte:head><title>{m.page_deals()} · DiscLens</title></svelte:head>

{#if data.view === 'empty'}
	<PageHeading title={m.page_deals()} />
	<EmptyState
		title={m.want_empty_title()}
		body={m.want_empty_body()}
		actionHref={href('/settings')}
		actionLabel={m.want_empty_action()}
	/>
{:else}
	<PageHeading title={m.page_deals()} count={count.toLocaleString(intlLocale())} />
	{#if data.view === 'collecting'}
		<p class="m-0 font-mono text-[12px] text-muted" data-testid="collecting-note">
			{m.deals_collecting()}
		</p>
		<ul class="m-0 flex list-none flex-col border-t border-line p-0" data-testid="wants-by-price">
			{#each data.wants as w (w.id)}
				<li data-testid="release-item">
					<ReleaseRow release={w} price={w.lowestPrice} numForSale={w.numForSale} priceCheckedAt={w.priceCheckedAt} currency={data.currency} />
				</li>
			{/each}
		</ul>
	{:else if data.view === 'none'}
		<EmptyState title={m.deals_none_title()} body={m.deals_none_body()} />
	{:else}
		<ul
			data-testid="deal-list"
			aria-label={m.deals_list_label()}
			class="m-0 flex list-none flex-col border-t border-line p-0"
		>
			{#each data.deals as d (d.want.id)}
				<li data-testid="deal-item">
					<ReleaseRow
						release={d.want}
						price={d.want.lowestPrice}
						priceCheckedAt={d.want.priceCheckedAt}
						currency={data.currency}
						tag={reasonLabel(d)}
					/>
				</li>
			{/each}
		</ul>
	{/if}
	<DiscogsAttribution href={wantlistUrl(data.user?.username ?? '')} class="self-start" />
{/if}
