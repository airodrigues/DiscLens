<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { slotClass } from '#lib/genre-colors.js';

	type Item = { label: string; count: number; genre?: string | null; slot?: number };
	let { items, compact = false }: { items: Item[]; compact?: boolean } = $props();

	const max = $derived(Math.max(0, ...items.map((i) => i.count)));
	const width = (n: number) => (max === 0 ? 0 : (n / max) * 100);
</script>

{#if max === 0}
	<p class="m-0 text-[14px] text-muted">{m.dash_chart_empty()}</p>
{:else if compact}
	<ul class="m-0 flex list-none flex-col gap-2.5 p-0 text-[14px]">
		{#each items as it (it.label)}
			<li class="flex flex-col gap-1" title="{it.label}: {it.count}">
				<div class="flex justify-between gap-2">
					<span class="min-w-0 truncate">{it.label}</span>
					<span class="font-mono text-[12px] text-muted">{it.count}</span>
				</div>
				<div class="h-[3px] bg-series3" style="width: {width(it.count)}%"></div>
			</li>
		{/each}
	</ul>
{:else}
	<ol class="m-0 flex list-none flex-col p-0">
		{#each items as it, i (it.label)}
			<li
				title="{it.label}{it.genre ? ` (${it.genre})` : ''}: {it.count}"
				class="grid grid-cols-[24px_minmax(0,1fr)_44px] items-center gap-3 border-b border-line py-2 text-[14px]"
			>
				<span class="font-mono text-[12px] text-muted">{String(i + 1).padStart(2, '0')}</span>
				<div class="flex min-w-0 flex-col gap-1.5">
					<div class="flex justify-between gap-2">
						<span class="min-w-0 truncate">{it.label}</span>
						{#if it.genre}<span class="shrink-0 text-[12px] text-muted">{it.genre}</span>{/if}
					</div>
					<div class="h-1 rounded-r-[2px] {slotClass(it.slot ?? 0)}" style="width: {width(it.count)}%"></div>
				</div>
				<span class="text-right font-mono text-[12px] text-muted">{it.count}</span>
			</li>
		{/each}
	</ol>
{/if}
