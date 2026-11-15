<script lang="ts">
	import { ExternalLink } from 'lucide-svelte';
	import { releaseUrl } from '#lib/discogs-links.js';
	import { m } from '#lib/paraglide/messages.js';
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
			<CoverThumb src={r.thumb} size={240} seed={r.id} fluid />
			<div class="mt-2 flex items-start gap-1">
				<div class="min-w-0 flex-1">
					<div class="line-clamp-2 text-[14px] leading-[1.25] font-semibold [overflow-wrap:anywhere]">
						{r.title}
					</div>
					<div class="mt-0.5 truncate text-[13px] text-muted">{r.artist}</div>
				</div>
				<a
					href={releaseUrl(r.id)}
					target="_blank"
					rel="noopener"
					aria-label={m.view_on_discogs()}
					title={m.view_on_discogs()}
					class="-mt-2 -mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center text-muted hover:text-ink"
				>
					<ExternalLink size={18} aria-hidden="true" />
				</a>
			</div>
		</li>
	{/each}
</ul>
