<script lang="ts">
	// Muted block colours stand in for album art; the only colours outside the token palette.
	const PALETTE = ['#B5472F', '#3F6B5C', '#8A6A2B', '#4B5A8C', '#7A8B6F', '#6B4B6E'];

	let { src, size, seed }: { src: string | null; size: number; seed: number } = $props();

	let failed = $state(false);
	$effect(() => {
		src;
		failed = false;
	});
	const color = $derived(PALETTE[Math.abs(seed) % PALETTE.length]);
</script>

{#if src && !failed}
	<img
		{src}
		alt=""
		aria-hidden="true"
		width={size}
		height={size}
		loading="lazy"
		onerror={() => (failed = true)}
		class="shrink-0 object-cover"
		style="width: {size}px; height: {size}px; background: {color}"
	/>
{:else}
	<div
		aria-hidden="true"
		class="shrink-0"
		style="width: {size}px; height: {size}px; background: {color}"
	></div>
{/if}
