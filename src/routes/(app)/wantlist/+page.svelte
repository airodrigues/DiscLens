<script lang="ts">
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import { wantlistUrl } from '#lib/discogs-links.js';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import PageHeading from '#lib/components/PageHeading.svelte';
	import ReleaseRow from '#lib/components/ReleaseRow.svelte';

	let { data } = $props();
</script>

<svelte:head><title>{m.page_wantlist()} · DiscLens</title></svelte:head>

{#if data.wants.length === 0}
	<PageHeading title={m.page_wantlist()} />
	<EmptyState
		title={m.want_empty_title()}
		body={m.want_empty_body()}
		actionHref={href('/settings')}
		actionLabel={m.want_empty_action()}
	/>
{:else}
	<PageHeading title={m.page_wantlist()} count={data.wants.length.toLocaleString(intlLocale())} />
	<ul
		data-testid="release-list"
		aria-label={m.want_list_label()}
		class="m-0 flex list-none flex-col border-t border-line p-0"
	>
		{#each data.wants as w (w.id)}
			<li data-testid="release-item">
				<ReleaseRow release={w} price={w.lowestPrice} numForSale={w.numForSale} priceCheckedAt={w.priceCheckedAt} currency={data.currency} />
			</li>
		{/each}
	</ul>
	<DiscogsAttribution href={wantlistUrl(data.user?.username ?? '')} class="self-start" />
{/if}
