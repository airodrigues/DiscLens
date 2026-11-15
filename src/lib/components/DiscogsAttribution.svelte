<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	let { href, class: className = '' }: { href: string; class?: string } = $props();
</script>

<a
	{href}
	target="_blank"
	rel="noopener"
	class="inline-flex min-h-11 items-center font-mono text-[12px] text-muted underline-offset-4 hover:underline focus-visible:underline {className}"
	>{m.attribution_data()}</a
>
