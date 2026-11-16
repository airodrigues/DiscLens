<script lang="ts">
		import { onMount, untrack } from 'svelte';
	import { invalidate, invalidateAll } from '$app/navigation';
	import { placeCountries } from '#lib/countries.js';
	import mapIds from '#lib/geo/map-ids.json';
	import { eventsSince, mergeCountryEvents } from '#lib/country-progress.js';
	import { pruneCountryEvents, watchCountryEvents, workEvents } from '#lib/work-events.svelte.js';
	import { href } from '#lib/i18n.js';
	import { shouldReveal } from '#lib/badge/reveal.js';
	import BadgeReveal from '#lib/components/BadgeReveal.svelte';
	import { isFresh } from '#lib/freshness.js';
	import { clock } from '#lib/now.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';
	import { formatDiscogsMoney } from '#lib/money.js';
	import Badge from '#lib/components/Badge.svelte';
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import { collectionUrl } from '#lib/discogs-links.js';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import HBarList from '#lib/components/HBarList.svelte';
	import MonthBars from '#lib/components/MonthBars.svelte';
	import MonoLabel from '#lib/components/MonoLabel.svelte';
	import PageHeading from '#lib/components/PageHeading.svelte';
	import ReleaseRow from '#lib/components/ReleaseRow.svelte';
	import PressingMap from '#lib/components/PressingMap.svelte';
	import RankList from '#lib/components/RankList.svelte';
	import RandomPick from '#lib/components/RandomPick.svelte';
	import StackedBar from '#lib/components/StackedBar.svelte';
	import StackedColumns from '#lib/components/StackedColumns.svelte';
	import Stat from '#lib/components/Stat.svelte';
	import { reasonLabel } from '#lib/deal-label.js';

	let { data } = $props();

	// The reveal of a new badge genre: client only (effects never run on the server). It also opens when a sync
	// finishes while this page is mounted and changes data.badge; shownGenre stops the same genre replaying.
	let revealing = $state(false);
	let shownGenre: string | null = null;
	$effect(() => {
		const genre = data.badge.badge?.genre ?? null;
		if (genre !== null && genre !== shownGenre && shouldReveal(data.badge.badge, data.badge.seenGenre)) {
			shownGenre = genre;
			revealing = true;
		}
	});
	async function revealClosed() {
		revealing = false;
		try {
			const res = await fetch(href('/api/badge/seen'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ genre: shownGenre })
			});
			// Refresh the shell so coming back to the Painel without a reload does not replay the reveal.
			if (res.ok) await invalidate('app:shell');
		} catch {
			// silent: the reveal may simply replay next time
		}
	}

	// The pressing map fills live: the worker publishes each country it fetches (no server read), merged into the loaded counts.
	// Only answers stored at or after the server time of the loaded data count (an older load already includes the rest, and a
	// reload whose read predated a batch keeps that batch). When the last country is in, the page reloads once so every other
	// chart is exact too. Answers are only collected while this page is mounted.
	const DRAWABLE = new Set<string>(mapIds);
	const liveEvents = $derived(eventsSince(workEvents.events, data.countriesAt));
	const live = $derived(mergeCountryEvents({ rows: data.countryRows, unknown: data.countriesUnknown, pending: data.countriesPending }, liveEvents));
	const liveMap = $derived(liveEvents.length > 0 ? placeCountries(live.rows, DRAWABLE) : data.countryMap);
	// While Discogs has refused the token nothing is being looked up: no progress line.
	const pending = $derived(data.reconnectNeeded ? 0 : live.pending);
	onMount(() => watchCountryEvents());
	$effect(() => {
		const at = data.countriesAt;
		untrack(() => pruneCountryEvents(at));
	});
	let finishing = false;
	$effect(() => {
		if (liveEvents.length > 0 && live.pending === 0 && !finishing) {
			finishing = true;
			void invalidateAll()
				.catch(() => {})
				.finally(() => (finishing = false));
		}
	});
	// The "loading countries · N of M" text on the map: the first value at once, later ones at most every four seconds
	// (it is a polite live region), and it goes away the moment nothing is pending.
	const mapDone = $derived(Math.max(0, data.total - pending));
	let shownDone = $state<number | null>(null);
	let shownAt = 0;
	let shownTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const done = mapDone;
		const left = pending;
		untrack(() => {
			clearTimeout(shownTimer);
			if (left === 0) return void (shownDone = null);
			const wait = shownDone === null ? 0 : shownAt + 4000 - Date.now();
			const show = () => {
				shownDone = done;
				shownAt = Date.now();
			};
			if (wait <= 0) show();
			else shownTimer = setTimeout(show, wait);
		});
	});
	onMount(() => () => clearTimeout(shownTimer));
	const loadingText = $derived(
		pending > 0 && shownDone !== null
			? m.dash_countries_progress({ done: shownDone.toLocaleString(intlLocale()), total: data.total.toLocaleString(intlLocale()) })
			: null
	);

	const genreRanks = $derived(data.genres.buckets.map((_, i) => i + 1));
	const grid = 'grid grid-cols-[repeat(auto-fit,minmax(340px,1fr))] gap-x-14 gap-y-12';
	const sub = 'm-0 mt-1.5 text-[14px] text-muted';
	const h2 = 'm-0 text-[18px] font-semibold';
	const section = 'min-w-0 border-t border-line pt-4';
	const note = 'm-0 mt-2 font-mono text-[12px] text-muted';
</script>

<svelte:head><title>{m.page_dashboard()} · DiscLens</title></svelte:head>

{#if data.total === 0}
	<PageHeading title={m.page_dashboard()} />
	<EmptyState
		title={m.dash_empty_title()}
		body={m.dash_empty_body()}
		actionHref={href('/settings')}
		actionLabel={m.dash_empty_action()}
	/>
{:else}
	<div class="flex flex-col gap-4">
	<header class="flex flex-col gap-6 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between">
		<div class="flex items-end justify-between gap-3 lg:justify-start lg:gap-8">
		<div class="min-w-0">
			<MonoLabel>{m.dash_eyebrow({ user: data.user?.username ?? '' })}</MonoLabel>
			<h1 class="m-0 mt-2 text-[40px] leading-none font-extrabold tracking-[-0.03em] lg:text-[56px]">
				{m.dash_records({ count: data.total.toLocaleString(intlLocale()) })}
			</h1>
		</div>
		{#if data.badge.badge}
			<a
				href={href('/badge')}
				data-testid="dash-badge"
				aria-label={m.badge_link_aria({ genre: data.badge.badge.genre })}
				class="flex min-w-16 flex-none flex-col items-center gap-1 text-ink no-underline hover:text-ink"
			>
				<Badge genre={data.badge.badge.genre} size={60} />
				<span class="font-mono text-[11px] text-muted">{data.badge.badge.genre}</span>
			</a>
		{/if}
		</div>
		<RandomPick initial={data.pick} />
	</header>
	<DiscogsAttribution href={collectionUrl(data.user?.username ?? '')} class="self-start" />
	</div>

	<section
		aria-label={m.dash_summary()}
		class="grid grid-cols-1 gap-x-10 border-t border-ink sm:grid-cols-2 lg:grid-cols-5"
	>
		<div class="min-w-0 py-5 sm:col-span-2">
			<div><MonoLabel>{m.dash_value_label()}</MonoLabel></div>
			{#if data.value && !isFresh(data.value.fetchedAt, clock.now)}
				<div data-testid="value-updating" class="mt-2 text-[14px] text-muted">{m.fresh_updating()}</div>
			{:else if data.value}
				<div class="mt-2 text-[40px] font-extrabold tracking-[-0.02em]">{formatDiscogsMoney(data.value.median, data.currency)}</div>
				<div aria-hidden="true" class="relative mt-[18px] h-0.5 bg-bar">
					<span class="absolute -top-[5px] left-[38%] h-3 w-3 rounded-full bg-accent"></span>
				</div>
				<div class="mt-2.5 flex justify-between gap-4 font-mono text-[12px] text-muted">
					<span>{m.dash_value_min({ value: formatDiscogsMoney(data.value.minimum, data.currency) })}</span>
					<span>{m.dash_value_max({ value: formatDiscogsMoney(data.value.maximum, data.currency) })}</span>
				</div>
			{:else}
				<div class="mt-2 text-[14px] text-muted">{m.dash_value_none()}</div>
			{/if}
		</div>
		<Stat label={m.dash_wantlist()} value={String(data.wantCount)} hint={m.dash_wantlist_hint()} />
		<Stat
			label={m.dash_deals()}
			value={String(data.dealCount)}
			hint={m.dash_deals_hint()}
			accent={data.dealCount > 0}
		/>
		<Stat label={m.dash_added12()} value={'+' + data.added12.toLocaleString(intlLocale())} hint={m.dash_added12_hint()} />
	</section>

	<section class={section}>
		<PressingMap map={liveMap} unknown={live.unknown} pending={pending} total={data.total} {loadingText} doneText={m.dash_countries_done()} />
	</section>

	<div class={grid}>
		<section class={section}>
			<h2 class={h2}>{m.dash_by_decade()}</h2>
			<p class={sub}>{m.dash_decade_note()}</p>
			<div class="mt-3.5"><StackedColumns stacks={data.decadeStacks} genreSlots={data.genreSlots} /></div>
			{#if data.decades.unknown > 0}
				<p class={note}>{m.dash_unknown_year({ count: data.decades.unknown })}</p>
			{/if}
		</section>
		<section class={section}>
			<h2 class={h2}>{m.dash_by_genre()}</h2>
			<p class={sub}>{m.dash_genre_note()}</p>
			<div class="mt-5"><HBarList data={data.genres.buckets} slots={genreRanks} /></div>
			{#if data.genres.unknown > 0}
				<p class={note}>{m.dash_unknown_genre({ count: data.genres.unknown })}</p>
			{/if}
		</section>
	</div>

	<div class={grid}>
		<section class={section}>
			<h2 class={h2}>{m.dash_styles()}</h2>
			<p class={sub}>{m.dash_styles_note()}</p>
			<div class="mt-4"><RankList items={data.styles} /></div>
		</section>
		<section class={section}>
			<div class="flex flex-wrap items-baseline justify-between gap-x-4">
				<h2 class={h2}>{m.dash_growth()}</h2>
				<span class="font-mono text-[12px] text-muted">{m.dash_growth_meta()}</span>
			</div>
			<div class="mt-6"><MonthBars months={data.months} /></div>
			<div class="mt-7 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-8 gap-y-7">
				<div class="min-w-0">
					<h3 class="m-0 mb-2.5 text-[15px] font-semibold">{m.dash_artists()}</h3>
					<RankList items={data.artists} compact />
				</div>
				<div class="min-w-0">
					<h3 class="m-0 mb-2.5 text-[15px] font-semibold">{m.dash_labels()}</h3>
					<RankList items={data.labels} compact />
				</div>
			</div>
		</section>
	</div>

	<div class="grid grid-cols-1 gap-x-14 gap-y-12 lg:grid-cols-3">
		<section class={section}>
			<h2 class={h2}>{m.dash_formats()}</h2>
			<div class="mt-[18px]"><StackedBar data={data.formats} /></div>
		</section>
		<section class="{section} lg:col-span-2">
			<div class="flex items-baseline justify-between gap-4">
				<h2 class={h2}>{m.dash_deals_title()}</h2>
				<a href={href('/deals')} class="text-[14px]">{m.dash_deals_all()}</a>
			</div>
			{#if data.deals.length === 0}
				<p class="m-0 mt-3 text-[14px] text-muted">
					{data.dealsCollecting ? m.dash_deals_collecting() : m.deals_none_title()}
				</p>
			{:else}
				<ul class="m-0 mt-3 flex list-none flex-col p-0" data-testid="dash-deals">
					{#each data.deals as d (d.want.id)}
						<li>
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
		</section>
	</div>
{/if}

{#if revealing && data.badge.badge}
	<BadgeReveal badge={data.badge.badge} onclose={revealClosed} />
{/if}
