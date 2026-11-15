<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';

	let { months }: { months: Array<{ month: string; count: number }> } = $props();

	const PLOT = 140;
	const max = $derived(Math.max(0, ...months.map((x) => x.count)));
	const peak = $derived(months.findIndex((x) => x.count === max));
	const last = $derived(months.length - 1);
	const fmt = $derived(new Intl.DateTimeFormat(intlLocale(), { month: 'short', year: '2-digit', timeZone: 'UTC' }));
	const name = (month: string) => fmt.format(new Date(`${month}-01T00:00:00Z`)).replace('.', '');
	const showAxis = (i: number) => i % 6 === 0 || i === last;
	const tip = (i: number) =>
		`${name(months[i].month)}: ${months[i].count}${i === last ? ` (${m.dash_current_month()})` : ''}`;
	const summary = $derived(
		max === 0
			? ''
			: `${m.dash_growth()}: ${m.dash_growth_meta()}. ${m.dash_growth_summary({
					name: name(months[last].month),
					current: months[last].count,
					total: months.slice(-12).reduce((n, x) => n + x.count, 0)
				})} ${name(months[peak].month)}: ${max}.`
	);
</script>

{#if max === 0}
	<p class="m-0 text-[14px] text-muted">{m.dash_chart_empty()}</p>
{:else}
	<div role="img" aria-label={summary}>
		<div class="flex items-end gap-[3px] border-b border-bar" style="height: {PLOT + 40}px">
			{#each months as mo, i (mo.month)}
				<div
					title={tip(i)}
					class="flex h-full min-w-0 flex-1 basis-0 flex-col items-center justify-end gap-1.5"
				>
					<span class="font-mono text-[11px]">{i === peak || i === last ? mo.count : ''}</span>
					<div
						data-testid="month-bar"
						class="w-full rounded-t-[2px] {i === last ? 'bg-accent' : 'bg-s6'}"
						style="height: {mo.count === 0 ? 0 : Math.max(2, Math.round((mo.count / max) * PLOT))}px"
					></div>
				</div>
			{/each}
		</div>
		<div class="mt-2 flex gap-[3px] font-mono text-[11px] text-muted">
			{#each months as mo, i (mo.month)}
				<span
					class="flex min-w-0 flex-1 basis-0 whitespace-nowrap {i === last ? 'justify-end' : ''} {i === last - 5 ? 'max-sm:opacity-0' : ''}"
					>{showAxis(i) ? name(mo.month) : ''}</span
				>
			{/each}
		</div>
	</div>
{/if}
