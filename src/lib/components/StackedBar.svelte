<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { percentLabels, type Bucket } from '#lib/stats.js';

	let { data }: { data: Array<Bucket & { share: number }> } = $props();

	const SERIES = ['bg-s7', 'bg-s8', 'bg-series3', 'bg-bar'];
	const OTHER = 'bg-series4';

	const segments = $derived.by(() => {
		const head = data.slice(0, SERIES.length).map((b, i) => ({ ...b, color: SERIES[i] }));
		const rest = data.slice(SERIES.length);
		if (rest.length === 0) return head;
		return [
			...head,
			{
				label: m.dash_other(),
				count: rest.reduce((n, b) => n + b.count, 0),
				share: rest.reduce((n, b) => n + b.share, 0),
				color: OTHER
			}
		];
	});
	// Rounded together so the shown numbers add up to 100.
	const labels = $derived(percentLabels(segments.map((s) => s.share)));
	const summary = $derived(segments.map((s, i) => `${s.label}: ${labels[i]}`).join(', '));
</script>

{#if segments.length === 0}
	<p class="m-0 text-[14px] text-muted">{m.dash_chart_empty()}</p>
{:else}
	<div role="img" aria-label={summary}>
		<div class="flex h-4 gap-0.5">
			{#each segments as s, i (s.label)}
				<div
					title="{s.label}: {s.count}"
					class="{s.color} {i === 0 ? 'rounded-l-[2px]' : ''} {i === segments.length - 1 ? 'rounded-r-[2px]' : ''}"
					style="width: {s.share * 100}%"
				></div>
			{/each}
		</div>
		<ul class="m-0 mt-3 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0 font-mono text-[12px]">
			{#each segments as s, i (s.label)}
				<li class="flex items-center gap-1.5">
					<span class="inline-block h-2.5 w-2.5 rounded-[2px] {s.color}"></span>{s.label}
					{labels[i]}
				</li>
			{/each}
		</ul>
	</div>
{/if}
