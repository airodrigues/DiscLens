<script lang="ts">
	import { Check, Heart } from 'lucide-svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		status,
		compact = false
	}: { status: 'want' | 'have' | 'have-other'; compact?: boolean } = $props();

	const tag = 'inline-flex items-center gap-1.5 rounded-[2px] px-2 py-1 font-mono text-[12px]';
</script>

{#if status === 'want'}
	{#if compact}
		<span class="{tag} bg-accent text-bg">
			<Heart size={12} fill="currentColor" stroke="currentColor" aria-hidden="true" />
			{m.status_want()}
		</span>
	{:else}
		<div
			class="flex items-center gap-2.5 bg-accent px-3.5 py-3 text-[16px] font-extrabold tracking-[0.02em] text-bg uppercase"
		>
			<Heart size={20} fill="currentColor" stroke="currentColor" aria-hidden="true" />
			{m.status_want()}
		</div>
	{/if}
{:else}
	<span class="{tag} border border-ink text-ink">
		<Check size={12} strokeWidth={3} aria-hidden="true" />
		{status === 'have' ? m.status_have() : m.status_have_other()}
	</span>
{/if}
