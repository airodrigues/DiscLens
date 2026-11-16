<script lang="ts">
	import { untrack } from 'svelte';
	import { startWork } from '#lib/work-driver.svelte.js';

	let { children } = $props();

	// Countries and prices come from this browser (one tab at a time, only while visible).
	// untrack: the sync status read inside must not restart the worker on every change.
	$effect(() => untrack(() => startWork()));
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>

{@render children()}
