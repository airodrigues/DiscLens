<script lang="ts">
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import ReleaseRow from '#lib/components/ReleaseRow.svelte';

	let { data } = $props();
</script>

{#if data.wants.length === 0}
	<EmptyState
		title={m.want_empty_title()}
		body={m.want_empty_body()}
		actionHref={href('/settings')}
		actionLabel={m.want_empty_action()}
	/>
{:else}
	<h1
		class="m-0 flex flex-wrap items-baseline gap-x-4 text-[32px] font-extrabold tracking-[-0.03em] lg:text-[56px] lg:leading-none"
	>
		{m.page_wantlist()}
		<span class="font-mono text-[16px] font-normal tracking-normal text-muted lg:text-[20px]">
			{data.wants.length.toLocaleString(intlLocale())}
		</span>
	</h1>
	<ul
		data-testid="release-list"
		aria-label={m.want_list_label()}
		class="m-0 flex list-none flex-col border-t border-line p-0"
	>
		{#each data.wants as w (w.id)}
			<li data-testid="release-item">
				<ReleaseRow release={w} price={w.lowestPrice} numForSale={w.numForSale} currency={data.currency} />
			</li>
		{/each}
	</ul>
{/if}
