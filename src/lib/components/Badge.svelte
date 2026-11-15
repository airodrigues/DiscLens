<script lang="ts">
	import { genreArt } from '#lib/badge/genres.js';
	import { m } from '#lib/paraglide/messages.js';

	// The genre badge: a record whose label carries the genre color and pictogram (docs/design/mockups/selo/Selo.dc.html).
	// discClass / labelClass let the reveal animation move the disc and the label separately.
	let {
		genre,
		size,
		discClass = '',
		labelClass = ''
	}: { genre: string; size: number; discClass?: string; labelClass?: string } = $props();

	const art = $derived(genreArt(genre));
</script>

<div style="width: {size}px; height: {size}px; flex: 0 0 auto">
	<svg
		viewBox="0 0 200 200"
		width="100%"
		height="100%"
		role="img"
		aria-label={m.badge_aria({ genre })}
		style="display: block; overflow: visible"
	>
		<g class={discClass} style="transform-origin: 100px 100px; transform-box: view-box">
			<circle cx="100" cy="100" r="98" fill="#121110" />
			<circle cx="100" cy="100" r="91" fill="none" stroke="#2A2926" stroke-width="1" />
			<circle cx="100" cy="100" r="85" fill="none" stroke="#2A2926" stroke-width="1" />
			<circle cx="100" cy="100" r="79" fill="none" stroke="#2A2926" stroke-width="1" />
			<circle cx="100" cy="100" r="73" fill="none" stroke="#2A2926" stroke-width="1" />
			<circle cx="100" cy="100" r="67" fill="none" stroke="#2A2926" stroke-width="1" />
			<path
				d="M 34 70 A 72 72 0 0 1 70 34"
				fill="none"
				stroke="#F1EDE4"
				stroke-opacity="0.07"
				stroke-width="10"
				stroke-linecap="round"
			/>
			<circle cx="100" cy="100" r="58" fill={art.color} />
		</g>
		<g class={labelClass} style="transform-origin: 100px 100px; transform-box: view-box">
			<g
				transform="translate(100 100) scale(1.5) translate(-32 -32)"
				fill="none"
				stroke="#1C1B19"
				stroke-width="3"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				{#each art.paths as d (d)}
					<path {d} />
				{/each}
			</g>
		</g>
	</svg>
</div>
