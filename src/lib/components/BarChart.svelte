<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { Bucket } from '#lib/stats.js';

	let { data, shortLabel }: { data: Bucket[]; shortLabel?: (label: string) => string } = $props();

	const MAX_HEIGHT = 200;
	const max = $derived(Math.max(0, ...data.map((b) => b.count)));
	const summary = $derived(data.map((b) => `${b.label}: ${b.count}`).join(', '));
	const peak = $derived(data.findIndex((b) => b.count === max));
	const barHeight = (count: number) =>
		count === 0 ? 0 : Math.max(2, Math.round((count / max) * MAX_HEIGHT));
</script>

{#if max === 0}
	<p class="m-0 text-[14px] text-muted">{m.dash_chart_empty()}</p>
{:else}
	<div
		role="img"
		aria-label={summary}
		class="flex items-end gap-2.5 font-mono text-[12px] lg:gap-2.5"
		style="height: {MAX_HEIGHT + 56}px"
	>
		{#each data as bucket, i (bucket.label)}
			<div class="flex min-w-0 flex-1 basis-0 flex-col items-center gap-2">
				<span>{bucket.count}</span>
				<div
					class="w-full {i === peak ? 'bg-accent' : 'bg-bar'}"
					style="height: {barHeight(bucket.count)}px"
				></div>
				<span class="whitespace-nowrap text-muted">{shortLabel ? shortLabel(bucket.label) : bucket.label}</span>
			</div>
		{/each}
	</div>
{/if}
