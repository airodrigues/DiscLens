<script lang="ts">
	import MonoLabel from './MonoLabel.svelte';
	let {
		label,
		value,
		hint,
		accent = false
	}: { label: string; value: string; hint?: string; accent?: boolean } = $props();
</script>

<div class="min-w-0 py-5">
	<div><MonoLabel>{label}</MonoLabel></div>
	<div
		class="mt-2 text-[40px] font-extrabold tracking-[-0.02em] {accent ? 'text-accent' : 'text-ink'}"
	>
		{value}
	</div>
	{#if hint}<div class="mt-2 text-[14px] text-muted">{hint}</div>{/if}
</div>
