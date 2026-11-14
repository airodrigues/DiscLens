<script lang="ts">
	import type { Snippet } from 'svelte';
	let { children }: { children: Snippet } = $props();
</script>

<span class="font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{@render children()}</span>
