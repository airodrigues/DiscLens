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

	onMount(() => {
		const ctrl = new AbortController();
		(async () => {
			try {
				const res = await fetch(asset('geo/world-110m.json'), { signal: ctrl.signal });
				if (!res.ok) throw new Error(String(res.status));
				shapes = (await res.json()) as Shape[];
			} catch (e) {
				if ((e as { name?: string }).name !== 'AbortError') failed = true;
			}
		})();
		return () => ctrl.abort();
	});

	// DOM order stays fixed (moving a focused node would drop focus); the selected (and focused: focus selects) outline is an overlay.
	// Inline outline:none because the global :focus-visible rule would draw the path's bounding box.
	const selShape = $derived(selected && shapes ? (shapes.find((s) => s.id === selected) ?? null) : null);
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
				{#each shapes as s, i (s.id ?? `x${i}`)}
					{@const n = s.id ? (counts.get(s.id) ?? 0) : 0}
					{#if n > 0 && s.id}
						{@const id = s.id}
						<path
							d={s.d}
							role="button"
							tabindex="0"
							aria-label={labels.get(id)}
							class="{FILLS[mapStep(n)]} cursor-pointer stroke-bg"
							style="outline: none"
							stroke-width="0.6"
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
				{#if selShape}
					<path
						d={selShape.d}
						aria-hidden="true"
						class="pointer-events-none fill-none stroke-ink"
						stroke-width="2"
						stroke-linejoin="round"
					/>
				{/if}
			</svg>
		{/if}
	</div>
{/if}
