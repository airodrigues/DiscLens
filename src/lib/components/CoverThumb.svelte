<script lang="ts">
	// Muted block colours stand in for album art; the only colours outside the token palette.
	const PALETTE = ['#B5472F', '#3F6B5C', '#8A6A2B', '#4B5A8C', '#7A8B6F', '#6B4B6E'];

	let {
		src,
		size,
		seed,
		fluid = false
	}: {
		src: string | null;
		/** Pixel size of the square; also the intrinsic size of the image when `fluid`. */
		size: number;
		seed: number;
		/** Fills the width of its container and stays square, instead of the fixed `size`. */
		fluid?: boolean;
	} = $props();

	// The address that failed to load: a new src is tried again, with no effect needed to reset a flag.
	let failedSrc = $state<string | null>(null);
	const failed = $derived(src !== null && failedSrc === src);
	// Non-integer, negative or non-finite seeds still pick a palette entry.
	const color = $derived(PALETTE[Math.abs(Math.trunc(Number.isFinite(seed) ? seed : 0)) % PALETTE.length]);
	const box = $derived(
		fluid ? `background: ${color}` : `width: ${size}px; height: ${size}px; background: ${color}`
	);
	const shape = $derived(fluid ? 'block h-auto aspect-square w-full object-cover' : 'shrink-0 object-cover');
</script>

{#if src && !failed}
	<img
		{src}
		alt=""
		aria-hidden="true"
		width={size}
		height={size}
		loading="lazy"
		onerror={() => (failedSrc = src)}
		class={shape}
		style={box}
	/>
{:else}
	<div aria-hidden="true" class={fluid ? 'aspect-square w-full' : 'shrink-0'} style={box}></div>
{/if}
