<script lang="ts">
	import { startWork } from '#lib/work-driver.svelte.js';

	let { children } = $props();

	// Countries and prices come from this browser (one tab at a time, only while visible).
	$effect(() => startWork());
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>

{@render children()}
