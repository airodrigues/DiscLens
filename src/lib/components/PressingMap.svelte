<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';
	import { countryName, mapStep, type PlacedCountries } from '#lib/countries.js';
	import WorldMap from '#lib/components/WorldMap.svelte';

	let {
		map,
		unknown,
		pending = 0,
		total,
		loadingText = null,
		doneText = ''
	}: { map: PlacedCountries; unknown: number; pending?: number; total: number; loadingText?: string | null; doneText?: string } = $props();
	// Records still being looked up are not "without a country" yet.
	const noCountry = $derived(Math.max(0, unknown - pending));

	const locale = $derived(intlLocale());
	const RAMP = ['bg-nodata', 'bg-map1', 'bg-map2', 'bg-map3', 'bg-map4', 'bg-map5'] as const;
	const label = 'font-mono text-[12px] font-medium tracking-[0.08em] text-muted uppercase';

	let selected = $state<string | null>(null);

	const nf = $derived(new Intl.NumberFormat(locale));
	const fmt = (n: number) => nf.format(n);
	let mapFocused = $state(false);
	const countText = (n: number) => (n === 1 ? m.dash_map_count_one() : m.dash_map_count({ count: fmt(n) }));

	const formerName = (discogs: string) =>
		discogs === 'German Democratic Republic (GDR)' ? m.dash_map_name_gdr() : discogs;
	const includesNote = (c: PlacedCountries['onMap'][number]) =>
		(c.merged ?? [])
			.map((x) => m.dash_map_includes({ count: fmt(x.count), name: formerName(x.discogs) }))
			.join(', ');

	const named = $derived(
		map.onMap.map((c) => ({ ...c, name: countryName(c.a2, locale), note: includesNote(c) }))
	);
	const counts = $derived(new Map(map.onMap.map((c) => [c.id, c.count])));
	const labels = $derived(new Map(named.map((c) => [c.id, `${c.name}: ${countText(c.count)}${c.note ? `, ${c.note}` : ''}`])));
	const TOP = 8;
	const top = $derived(named.slice(0, TOP));
	const rest = $derived(named.slice(TOP));
	const order = $derived(map.onMap.map((c) => c.id));
	const topMax = $derived(Math.max(1, top[0]?.count ?? 1));
	const sel = $derived(named.find((c) => c.id === selected) ?? null);
	const withCountry = $derived(Math.max(0, total - unknown));
	const countryTotal = $derived(map.onMap.length + map.offMap.filter((o) => o.kind !== 'region').length);
	const countriesText = $derived(
		countryTotal === 1 ? m.dash_map_meta_countries_one() : m.dash_map_meta_countries({ count: fmt(countryTotal) })
	);
	const recordsText = $derived(
		withCountry === 1 ? m.dash_map_meta_records_one() : m.dash_map_meta_records({ count: fmt(withCountry) })
	);
	const pct = $derived(sel && total > 0 ? Math.round((sel.count / total) * 1000) / 10 : 0);
	const legend = [
		{ l: '1–5', s: 1 },
		{ l: '6–20', s: 2 },
		{ l: '21–60', s: 3 },
		{ l: '61–200', s: 4 },
		{ l: '200+', s: 5 }
	] as const;
</script>

<div class="flex flex-col gap-5">
	<div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
		<div class="min-w-0 flex-[1_1_320px]">
			<h2 class="m-0 text-[18px] font-semibold">{m.dash_map_title()}</h2>
			<p class="m-0 mt-1.5 max-w-[62ch] text-[14px] leading-normal text-muted">{m.dash_map_intro()}</p>
		</div>
		<div class="font-mono text-[12px] text-muted">
			{m.dash_map_meta({ countries: countriesText, records: recordsText })}
		</div>
	</div>

	<div class="flex flex-wrap items-start gap-x-10 gap-y-7">
		<div class="flex min-w-0 flex-[999_1_520px] flex-col gap-3">
			<div data-testid="map-readout" aria-live={mapFocused ? 'off' : 'polite'} class="flex min-h-11 flex-wrap items-center gap-x-3.5 gap-y-1 border-b border-line pb-2.5">
				{#if sel}
					<span
						aria-hidden="true"
						class="h-3.5 w-3.5 rounded-[2px] outline outline-1 outline-bar {RAMP[mapStep(sel.count)]}"
					></span>
					<span class="min-w-0 text-[18px] font-semibold">{sel.name}</span>
					<span class="font-mono text-[14px] whitespace-nowrap">{countText(sel.count)}</span>
					<span class="font-mono text-[12px] whitespace-nowrap text-muted">{m.dash_map_share({ pct: fmt(pct) })}</span>
					{#if sel.note}<span class="font-mono text-[12px] text-muted">{sel.note}</span>{/if}
				{:else}
					<span class="text-[14px] text-muted">{m.dash_map_hint()}</span>
				{/if}
			</div>
			<WorldMap {loadingText} {doneText} {counts} {labels} {selected} {order} onfocuschange={(v) => (mapFocused = v)} onpick={(id) => (selected = id)} />
			<div class="flex flex-wrap items-center gap-x-3.5 gap-y-2 font-mono text-[12px] text-muted">
				<span>{m.dash_map_legend()}</span>
				{#each legend as k (k.s)}
					<span class="inline-flex items-center gap-1.5">
						<span aria-hidden="true" class="h-2.5 w-[18px] rounded-[2px] outline outline-1 outline-line {RAMP[k.s]}"></span>{k.l}
					</span>
				{/each}
				<span class="inline-flex items-center gap-1.5">
					<span aria-hidden="true" class="h-2.5 w-[18px] rounded-[2px] bg-nodata outline outline-1 outline-line"></span>{m.dash_map_none()}
				</span>
			</div>
		</div>

		<div class="flex min-w-0 flex-[1_1_260px] flex-col gap-[22px]">
			<div>
				<h3 class="m-0 {label}">{m.dash_map_top()}</h3>
				<ol class="m-0 mt-1.5 flex list-none flex-col p-0">
					{#each top as t, i (t.id)}
						{@render row(t, i)}
					{/each}
				</ol>
				{#if rest.length > 0}
					<details>
						<summary
							class="flex min-h-11 cursor-pointer list-none items-center border-b border-line font-mono text-[12px] tracking-[0.08em] text-muted uppercase [&::-webkit-details-marker]:hidden"
							>{m.dash_map_all({ count: fmt(named.length) })}</summary
						>
						<ol class="m-0 flex list-none flex-col p-0">
							{#each rest as t, i (t.id)}
								{@render row(t, TOP + i)}
							{/each}
						</ol>
					</details>
				{/if}
			</div>
			{#if map.offMap.length > 0 || noCountry > 0}
				<div>
					{#if map.offMap.length > 0}
						<h3 class="m-0 {label}">{m.dash_map_off()}</h3>
						<p class="m-0 mt-1.5 text-[13px] leading-normal text-muted">{m.dash_map_off_intro()}</p>
						<ul class="m-0 mt-1.5 list-none p-0 text-[14px]">
							{#each map.offMap as o (o.discogs)}
								<li class="flex justify-between gap-3 border-b border-line py-[9px]">
									<span>
										{o.discogs}
										{#if o.kind !== 'other'}
											<span class="text-muted">· {o.kind === 'region' ? m.dash_map_region() : m.dash_map_former()}</span>
										{/if}
									</span>
									<span class="font-mono text-[12px] text-muted">{fmt(o.count)}</span>
								</li>
							{/each}
						</ul>
					{/if}
					{#if noCountry > 0}
						<p class="m-0 mt-2.5 font-mono text-[12px] text-muted">{noCountry === 1 ? m.dash_unknown_country_one() : m.dash_unknown_country({ count: fmt(noCountry) })}</p>
					{/if}
				</div>
			{/if}
		</div>
	</div>
</div>

{#snippet row(t: (typeof named)[number], i: number)}
	<li class="border-b border-line">
		<button
			type="button"
			aria-pressed={t.id === selected}
			onclick={() => (selected = t.id)}
			class="grid min-h-11 w-full cursor-pointer grid-cols-[22px_minmax(0,1fr)_40px] items-center gap-2.5 border-0 bg-transparent py-1.5 text-left text-[14px] text-ink"
		>
			<span class="font-mono text-[12px] text-muted">{String(i + 1).padStart(2, '0')}</span>
			<span class="flex min-w-0 flex-col gap-[5px]">
				<span class={t.id === selected ? 'font-semibold' : ''}>{t.name}</span>
				<span
					aria-hidden="true"
					class="h-[3px] bg-accent"
					style="width: {Math.max(2, Math.round((t.count / topMax) * 100))}%"
				></span>
			</span>
			<span class="text-right font-mono text-[12px] text-muted">{fmt(t.count)}</span>
		</button>
	</li>
{/snippet}
