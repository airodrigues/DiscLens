<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';

	let { class: className = '' }: { class?: string } = $props();
</script>

<div class="flex flex-col gap-1 font-mono text-[12px] leading-normal text-muted {className}">
	<p class="m-0" lang="en">{m.notice_discogs()}</p>
	{#if getLocale() !== 'en'}
		<p class="m-0">{m.notice_discogs_translation()}</p>
	{/if}
</div>
