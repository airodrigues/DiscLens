<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { Bucket } from '#lib/stats.js';

	let { data }: { data: Bucket[] } = $props();

	const max = $derived(Math.max(0, ...data.map((b) => b.count)));
	const summary = $derived(data.map((b) => `${b.label}: ${b.count}`).join(', '));
</script>

{#if max === 0}
	<p class="m-0 text-[14px] text-muted">{m.dash_chart_empty()}</p>
{:else}
	<div role="img" aria-label={summary} class="flex flex-col gap-3.5">
		{#each data as bucket (bucket.label)}
			<div class="grid grid-cols-[96px_minmax(0,1fr)_40px] items-center gap-3 text-[14px]">
				<span class="truncate">{bucket.label}</span>
				<div class="h-2.5 bg-ink" style="width: {(bucket.count / max) * 100}%"></div>
				<span class="text-right font-mono text-[12px] text-muted">{bucket.count}</span>
			</div>
		{/each}
	</div>
{/if}
