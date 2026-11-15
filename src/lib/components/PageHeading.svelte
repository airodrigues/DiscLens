<script lang="ts">
	// The one <h1> of a list screen, with an optional mono count. Rendered above the empty states too, so every
	// state of every page has exactly one h1 (EmptyState itself stays an h2).
	let { title, count }: { title: string; count?: string } = $props();
</script>

<h1
	class="m-0 flex flex-wrap items-baseline gap-x-4 text-[32px] font-extrabold tracking-[-0.03em] lg:text-[56px] lg:leading-none"
>
	{title}
	{#if count !== undefined}
		<span class="font-mono text-[16px] font-normal tracking-normal text-muted lg:text-[20px]">{count}</span>
	{/if}
</h1>
