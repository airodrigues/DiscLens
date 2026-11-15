<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { slotClass } from '#lib/genre-colors.js';

	type Segment = { label: string | null; slot: number; count: number };
	type Stack = { label: string; count: number; segments: Segment[] };

	let { stacks, genreSlots }: { stacks: Stack[]; genreSlots: string[] } = $props();

	const PLOT = 220;
	const max = $derived(Math.max(0, ...stacks.map((s) => s.count)));
	const h = (n: number) => (n === 0 ? 0 : Math.max(2, Math.round((n / max) * PLOT)));
	/** '1950s' -> '50s'. */
	const short = (label: string) => label.slice(-3);
	const segName = (s: Segment) => s.label ?? m.dash_other();
	const tip = (s: Stack) =>
		`${s.label}: ${s.count} (${s.segments.map((g) => `${segName(g)} ${g.count}`).join(', ')})`;
	const summary = $derived(stacks.map(tip).join('. '));
	const legend = $derived.by(() => {
		const used = new Set(stacks.flatMap((s) => s.segments.map((g) => g.slot)));
		const items = genreSlots.map((g, i) => ({ label: g, slot: i + 1 })).filter((x) => used.has(x.slot));
		if (used.has(0)) items.push({ label: m.dash_other(), slot: 0 });
		return items;
	});
</script>

{#if max === 0}
	<p class="m-0 text-[14px] text-muted">{m.dash_chart_empty()}</p>
{:else}
	<ul class="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[13px]">
		{#each legend as item (item.slot)}
			<li class="inline-flex items-center gap-1.5">
				<span aria-hidden="true" class="inline-block h-2.5 w-2.5 rounded-[2px] {slotClass(item.slot)}"></span>{item.label}
			</li>
		{/each}
	</ul>
	<div role="img" aria-label={summary} class="mt-5 flex items-end gap-3" style="height: {PLOT + 42}px">
		{#each stacks as stack (stack.label)}
			<div
				title={tip(stack)}
				class="flex min-w-0 flex-1 basis-0 flex-col items-stretch gap-2 text-center font-mono text-[12px]"
			>
				<span>{stack.count}</span>
				<div class="flex flex-col-reverse gap-0.5">
					{#each stack.segments as seg, i (seg.slot)}
						<div
							title="{stack.label} · {segName(seg)}: {seg.count}"
							class="{slotClass(seg.slot)} {i === stack.segments.length - 1 ? 'rounded-t-[2px]' : ''}"
							style="height: {h(seg.count)}px"
						></div>
					{/each}
				</div>
				<span class="whitespace-nowrap text-muted">{short(stack.label)}</span>
			</div>
		{/each}
	</div>
{/if}
