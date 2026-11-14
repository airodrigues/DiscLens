<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	let {
		page,
		pages,
		hrefFor
	}: { page: number; pages: number; hrefFor: (page: number) => string } = $props();

	const link =
		'inline-flex min-h-11 min-w-11 items-center justify-center border border-ink px-4 text-[14px] font-semibold text-ink no-underline hover:border-accent';
	const off =
		'inline-flex min-h-11 min-w-11 items-center justify-center border border-line px-4 text-[14px] font-semibold text-muted';
</script>

{#if pages > 1}
	<nav
		aria-label={m.pager_label()}
		class="flex items-center justify-between gap-3 border-t border-line pt-4"
	>
		{#if page > 1}
			<a href={hrefFor(page - 1)} rel="prev" class={link}>{m.pager_prev()}</a>
		{:else}
			<span class={off} aria-hidden="true">{m.pager_prev()}</span>
		{/if}
		<span class="font-mono text-[12px] tracking-[0.08em] text-muted uppercase">
			{m.pager_status({ page, pages })}
		</span>
		{#if page < pages}
			<a href={hrefFor(page + 1)} rel="next" class={link}>{m.pager_next()}</a>
		{:else}
			<span class={off} aria-hidden="true">{m.pager_next()}</span>
		{/if}
	</nav>
{/if}
