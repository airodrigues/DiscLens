<script lang="ts">
	import type { ReleaseSummary } from '#lib/types.js';
	import CoverThumb from './CoverThumb.svelte';

	let { items }: { items: Array<ReleaseSummary & { instanceId: number }> } = $props();
</script>

<ul
	data-testid="release-grid"
	class="m-0 grid list-none grid-cols-2 gap-x-4 gap-y-6 p-0 min-[560px]:grid-cols-3 min-[820px]:grid-cols-4 min-[1100px]:grid-cols-5 min-[1400px]:grid-cols-6"
>
	{#each items as r (r.instanceId)}
		<li data-testid="release-item" class="min-w-0">
			<div class="aspect-square w-full overflow-hidden [&>*]:!h-full [&>*]:!w-full">
				<CoverThumb src={r.thumb} size={240} seed={r.id} />
			</div>
			<div
				class="mt-2 line-clamp-2 text-[14px] leading-[1.25] font-semibold [overflow-wrap:anywhere]"
			>
				{r.title}
			</div>
			<div class="mt-0.5 truncate text-[13px] text-muted">{r.artist}</div>
		</li>
	{/each}
</ul>
