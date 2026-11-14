<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { Bucket } from '#lib/stats.js';

	let { data }: { data: Array<Bucket & { share: number }> } = $props();

	const SERIES = ['bg-accent', 'bg-ink', 'bg-series3', 'bg-series4'];
	const OTHER = 'bg-bar';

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
	const pct = (share: number) => `${Math.round(share * 100)}%`;
	const summary = $derived(segments.map((s) => `${s.label}: ${pct(s.share)}`).join(', '));
</script>

{#if segments.length === 0}
	<p class="m-0 text-[14px] text-muted">{m.dash_chart_empty()}</p>
{:else}
	<div role="img" aria-label={summary}>
		<div class="flex h-3.5 gap-0.5">
			{#each segments as s (s.label)}
				<div class={s.color} style="width: {s.share * 100}%"></div>
			{/each}
		</div>
		<ul class="m-0 mt-3 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0 font-mono text-[12px]">
			{#each segments as s (s.label)}
				<li class="flex items-center gap-1.5">
					<span class="inline-block h-2 w-2 {s.color}"></span>{s.label}
					{pct(s.share)}
				</li>
			{/each}
		</ul>
	</div>
{/if}
