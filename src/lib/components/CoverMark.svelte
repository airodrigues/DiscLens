<script lang="ts">
	import { Check, Heart } from 'lucide-svelte';
	import type { MatchStatus } from '#lib/match.js';

	// A small seal in the cover's bottom-right corner. Decorative: the row's text tag already says the same in words.
	let { status }: { status: MatchStatus } = $props();
	const wanted = $derived(status === 'want' || status === 'want-other');
</script>

<span
	data-testid="cover-mark"
	data-status={status}
	aria-hidden="true"
	class="absolute right-0 bottom-0 flex size-5 items-center justify-center rounded-[2px] ring-2 ring-bg {wanted
		? 'bg-accent text-bg'
		: 'bg-ink text-bg'}"
>
	{#if wanted}
		<Heart size={12} fill="currentColor" stroke="currentColor" />
	{:else}
		<Check size={14} strokeWidth={3} />
	{/if}
</span>
