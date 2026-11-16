<script lang="ts">
	import { untrack } from 'svelte';
	import { startWork } from '#lib/work-driver.svelte.js';

	let { children, data } = $props();
	// A derived boolean: an unrelated data reload must not restart the worker.
	const reconnectNeeded = $derived(data.reconnectNeeded);

	// Countries and prices come from this browser (one tab at a time, only while visible).
	// untrack: the sync status read inside must not restart the worker on every change.
	// Not while Discogs has refused the token: nothing could be fetched until the person reconnects.
	$effect(() => {
		if (reconnectNeeded) return;
		return untrack(() => startWork());
	});
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>

{@render children()}
