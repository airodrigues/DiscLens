<script lang="ts">
	import { LayoutGrid, List } from 'lucide-svelte';
	import { onMount } from 'svelte';
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import { collectionUrl } from '#lib/discogs-links.js';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import FilterBar from '#lib/components/FilterBar.svelte';
	import PageHeading from '#lib/components/PageHeading.svelte';
	import Pagination from '#lib/components/Pagination.svelte';
	import ReleaseGrid from '#lib/components/ReleaseGrid.svelte';
	import ReleaseRow from '#lib/components/ReleaseRow.svelte';

	let { data } = $props();

	const VIEW_KEY = 'dl_collection_view';
	// The server always renders the grid; the saved preference is applied after mount.
	let view = $state<'grid' | 'list'>('grid');
	onMount(() => {
		try {
			if (localStorage.getItem(VIEW_KEY) === 'list') view = 'list';
		} catch {
			// storage unavailable: keep the grid
		}
	});
	function setView(next: 'grid' | 'list') {
		view = next;
		try {
			localStorage.setItem(VIEW_KEY, next);
		} catch {
			// storage unavailable: the choice just won't persist
		}
	}

	const fmt = (n: number) => n.toLocaleString(intlLocale());
	const count = $derived(
		data.active
			? m.coll_of({ shown: fmt(data.total), total: fmt(data.totalAll) })
			: fmt(data.totalAll)
	);

	function pageHref(page: number): string {
		const sp = new URLSearchParams();
		for (const [k, v] of Object.entries(data.query)) if (v) sp.set(k, v);
		if (page > 1) sp.set('page', String(page));
		const qs = sp.toString();
		return href('/collection') + (qs ? `?${qs}` : '');
	}

	const toggle =
		'inline-flex h-11 w-11 cursor-pointer items-center justify-center border bg-transparent text-ink';
</script>

<svelte:head><title>{m.page_collection()} · DiscLens</title></svelte:head>

{#if data.totalAll === 0}
	<PageHeading title={m.page_collection()} />
	<EmptyState
		title={m.coll_empty_title()}
		body={m.coll_empty_body()}
		actionHref={href('/settings')}
		actionLabel={m.coll_empty_action()}
	/>
{:else}
	<header class="flex items-end justify-between gap-4">
		<PageHeading title={m.page_collection()} {count} />
		<div role="group" aria-label={m.coll_view_label()} class="flex shrink-0 gap-1">
			<button
				type="button"
				class="{toggle} {view === 'grid' ? 'border-ink' : 'border-line'}"
				aria-pressed={view === 'grid'}
				aria-label={m.coll_view_grid()}
				title={m.coll_view_grid()}
				onclick={() => setView('grid')}
			>
				<LayoutGrid size={20} aria-hidden="true" />
			</button>
			<button
				type="button"
				class="{toggle} {view === 'list' ? 'border-ink' : 'border-line'}"
				aria-pressed={view === 'list'}
				aria-label={m.coll_view_list()}
				title={m.coll_view_list()}
				onclick={() => setView('list')}
			>
				<List size={20} aria-hidden="true" />
			</button>
		</div>
	</header>

	<FilterBar
		values={data.query}
		folders={data.folders}
		formats={data.formats}
		decades={data.decades}
		genres={data.genres}
		active={data.active}
	/>

	{#if data.items.length === 0}
		<EmptyState
			title={m.coll_none_title()}
			body={m.coll_none_body()}
			actionHref={href('/collection')}
			actionLabel={m.filter_clear()}
		/>
	{:else if view === 'grid'}
		<ReleaseGrid items={data.items} />
	{:else}
		<ul
			data-testid="release-list"
			aria-label={m.coll_results()}
			class="m-0 flex list-none flex-col border-t border-line p-0"
		>
			{#each data.items as r (r.instanceId)}
				<li data-testid="release-item"><ReleaseRow release={r} /></li>
			{/each}
		</ul>
	{/if}

	<Pagination page={data.page} pages={data.pages} hrefFor={pageHref} />
	<DiscogsAttribution href={collectionUrl(data.user?.username ?? '')} class="self-start" />
{/if}
