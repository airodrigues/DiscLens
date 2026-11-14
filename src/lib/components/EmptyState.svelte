<script lang="ts">
	import Button from './Button.svelte';
	let {
		title,
		body,
		actionHref,
		actionLabel
	}: { title: string; body: string; actionHref?: string; actionLabel?: string } = $props();
</script>

<div class="flex flex-col items-start gap-3 border-t border-line pt-4">
	<h2 class="m-0 text-[18px] font-semibold">{title}</h2>
	<p class="m-0 max-w-prose text-[15px] text-muted">{body}</p>
	{#if actionHref && actionLabel}
		<Button variant="primary" href={actionHref}>{actionLabel}</Button>
	{/if}
</div>
