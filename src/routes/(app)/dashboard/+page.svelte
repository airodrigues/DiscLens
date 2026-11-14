<script lang="ts">
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import BarChart from '#lib/components/BarChart.svelte';
	import CoverThumb from '#lib/components/CoverThumb.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import HBarList from '#lib/components/HBarList.svelte';
	import MonoLabel from '#lib/components/MonoLabel.svelte';
	import RandomPick from '#lib/components/RandomPick.svelte';
	import StackedBar from '#lib/components/StackedBar.svelte';
	import Stat from '#lib/components/Stat.svelte';
	import type { Deal } from '#lib/types.js';

	let { data } = $props();

	function price(value: number | null): string {
		if (value === null) return '';
		try {
			return new Intl.NumberFormat(getLocale() === 'pt' ? 'pt-BR' : 'en-US', {
				style: 'currency',
				currency: data.currency,
				maximumFractionDigits: 0
			}).format(value);
		} catch {
			return String(value);
		}
	}

	function reasonLabel(d: Deal): string {
		if (d.reason === 'drop' && d.dropPct !== null) return m.dash_reason_drop({ pct: Math.round(d.dropPct) });
		return d.reason === 'back' ? m.dash_reason_back() : m.dash_reason_lowest();
	}

	const h2 = 'm-0 text-[18px] font-semibold';
	const section = 'min-w-0 border-t border-line pt-4';
	const note = 'm-0 mt-2 font-mono text-[12px] text-muted';
</script>

{#if data.total === 0}
	<EmptyState
		title={m.dash_empty_title()}
		body={m.dash_empty_body()}
		actionHref={href('/settings')}
		actionLabel={m.dash_empty_action()}
	/>
{:else}
	<header class="flex flex-col gap-6 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between">
		<div>
			<MonoLabel>{m.dash_eyebrow({ user: data.user?.username ?? '' })}</MonoLabel>
			<h1 class="m-0 mt-2 text-[40px] leading-none font-extrabold tracking-[-0.03em] lg:text-[56px]">
				{m.dash_records({ count: data.total.toLocaleString(getLocale() === 'pt' ? 'pt-BR' : 'en-US') })}
			</h1>
		</div>
		<RandomPick initial={data.pick} />
	</header>

	<section
		aria-label={m.dash_summary()}
		class="grid grid-cols-1 gap-x-10 border-t border-ink sm:grid-cols-2 lg:grid-cols-4"
	>
		<div class="min-w-0 py-5 sm:col-span-2">
			<div><MonoLabel>{m.dash_value_label()}</MonoLabel></div>
			{#if data.value}
				<div class="mt-2 text-[40px] font-extrabold tracking-[-0.02em]">{data.value.median}</div>
				<div aria-hidden="true" class="relative mt-[18px] h-0.5 bg-series4">
					<span class="absolute -top-[5px] left-[38%] h-3 w-3 rounded-full bg-accent"></span>
				</div>
				<div class="mt-2.5 flex justify-between gap-4 font-mono text-[12px] text-muted">
					<span>{m.dash_value_min({ value: data.value.minimum })}</span>
					<span>{m.dash_value_max({ value: data.value.maximum })}</span>
				</div>
			{:else}
				<div class="mt-2 text-[14px] text-muted">{m.dash_value_none()}</div>
			{/if}
		</div>
		<Stat label={m.dash_wantlist()} value={String(data.wantCount)} hint={m.dash_wantlist_hint()} />
		<Stat
			label={m.dash_deals()}
			value={String(data.deals.length)}
			hint={m.dash_deals_hint()}
			accent={data.deals.length > 0}
		/>
	</section>

	<div class="grid grid-cols-1 gap-x-14 gap-y-10 lg:grid-cols-2">
		<section class={section}>
			<h2 class={h2}>{m.dash_by_decade()}</h2>
			<div class="mt-5"><BarChart data={data.decades.buckets} /></div>
			{#if data.decades.unknown > 0}
				<p class={note}>{m.dash_unknown_year({ count: data.decades.unknown })}</p>
			{/if}
		</section>
		<section class={section}>
			<h2 class={h2}>{m.dash_by_genre()}</h2>
			<div class="mt-5"><HBarList data={data.genres.buckets} /></div>
			{#if data.genres.unknown > 0}
				<p class={note}>{m.dash_unknown_genre({ count: data.genres.unknown })}</p>
			{/if}
		</section>
	</div>

	<div class="grid grid-cols-1 gap-x-14 gap-y-10 lg:grid-cols-2">
		<div class="{section} flex flex-col gap-7">
			<section>
				<h2 class={h2}>{m.dash_formats()}</h2>
				<div class="mt-[18px]"><StackedBar data={data.formats} /></div>
			</section>
			<section>
				<h2 class={h2}>{m.dash_countries()}</h2>
				{#if data.countriesCollecting}
					<p class="m-0 mt-3 text-[14px] text-muted">{m.dash_countries_collecting()}</p>
				{:else}
					<ul class="m-0 mt-3 flex list-none flex-col p-0 text-[14px]">
						{#each data.countries.buckets as c (c.label)}
							<li class="flex justify-between border-b border-line py-[9px]">
								<span>{c.label}</span>
								<span class="font-mono text-[12px] text-muted">{c.count}</span>
							</li>
						{/each}
					</ul>
					{#if data.countries.unknown > 0}
						<p class={note}>{m.dash_unknown_country({ count: data.countries.unknown })}</p>
					{/if}
				{/if}
			</section>
		</div>
		<section class={section}>
			<div class="flex items-baseline justify-between gap-4">
				<h2 class={h2}>{m.dash_deals_title()}</h2>
				<a href={href('/deals')} class="text-[14px]">{m.dash_deals_all()}</a>
			</div>
			{#if data.deals.length === 0}
				<p class="m-0 mt-3 text-[14px] text-muted">{m.dash_deals_collecting()}</p>
			{:else}
				<ul class="m-0 mt-3 flex list-none flex-col p-0">
					{#each data.deals as d (d.want.id)}
						<li
							class="grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-line py-3 sm:grid-cols-[52px_minmax(0,1fr)_auto_auto]"
						>
							<CoverThumb src={d.want.thumb} size={52} seed={d.want.id} />
							<div class="min-w-0">
								<div class="text-[16px] font-semibold">{d.want.title}</div>
								<div class="mt-0.5 text-[14px] text-muted">
									{[d.want.artist, d.want.year].filter(Boolean).join(' · ')}
								</div>
							</div>
							<span class="border border-accent px-2 py-1 font-mono text-[12px] text-accent">
								{reasonLabel(d)}
							</span>
							<span class="min-w-[72px] text-right font-mono text-[15px]">{price(d.want.lowestPrice)}</span>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	</div>
{/if}
