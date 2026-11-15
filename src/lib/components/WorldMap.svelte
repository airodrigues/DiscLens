<script lang="ts">
	import { onMount } from 'svelte';
	import { asset } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { mapStep } from '#lib/countries.js';

	interface Shape {
		id: string | null;
		d: string;
	}

	let {
		counts,
		labels,
		selected,
		onpick
	}: {
		/** ISO numeric id -> number of records. */
		counts: ReadonlyMap<string, number>;
		/** ISO numeric id -> accessible label ("Brasil: 470 discos"), only for ids with data. */
		labels: ReadonlyMap<string, string>;
		selected: string | null;
		onpick: (id: string) => void;
	} = $props();

	const FILLS = ['fill-nodata', 'fill-map1', 'fill-map2', 'fill-map3', 'fill-map4', 'fill-map5'] as const;

	let shapes = $state<Shape[] | null>(null);
	let failed = $state(false);

	onMount(async () => {
		try {
			const res = await fetch(asset('geo/world-110m.json'));
			if (!res.ok) throw new Error(String(res.status));
			shapes = (await res.json()) as Shape[];
		} catch {
			failed = true;
		}
	});

	// The selected country is drawn last so its ink outline is not covered by neighbours.
	const ordered = $derived(
		shapes ? [...shapes].sort((a, b) => Number(a.id === selected) - Number(b.id === selected)) : []
	);
</script>

{#if failed}
	<p class="m-0 font-mono text-[12px] text-muted">{m.dash_map_error()}</p>
{:else}
	<div class="relative w-full" style="aspect-ratio: 960 / 470">
		{#if shapes === null}
			<div
				class="absolute inset-0 flex items-center justify-center rounded-[2px] border border-dashed border-line font-mono text-[12px] text-muted"
			>
				{m.dash_map_loading()}
			</div>
		{:else}
			<svg
				viewBox="0 0 960 470"
				role="group"
				aria-label={m.dash_map_aria()}
				class="absolute inset-0 block h-full w-full"
			>
				{#each ordered as s, i (s.id ?? `x${i}`)}
					{@const n = s.id ? (counts.get(s.id) ?? 0) : 0}
					{@const isSel = s.id !== null && s.id === selected}
					{#if n > 0 && s.id}
						{@const id = s.id}
						<path
							d={s.d}
							role="button"
							tabindex="0"
							aria-label={labels.get(id)}
							aria-pressed={isSel}
							class="{FILLS[mapStep(n)]} cursor-pointer outline-none {isSel ? 'stroke-ink' : 'stroke-bg'}"
							stroke-width={isSel ? 1.6 : 0.6}
							stroke-linejoin="round"
							onmouseenter={() => onpick(id)}
							onfocus={() => onpick(id)}
							onclick={() => onpick(id)}
							onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onpick(id))}
						/>
					{:else}
						<path
							d={s.d}
							aria-hidden="true"
							class="fill-nodata stroke-bg"
							stroke-width="0.6"
							stroke-linejoin="round"
						/>
					{/if}
				{/each}
			</svg>
		{/if}
	</div>
{/if}
