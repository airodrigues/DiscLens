<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	let {
		variant,
		href,
		children,
		...rest
	}: { variant: 'primary' | 'outline'; href?: string; children: Snippet } & HTMLButtonAttributes =
		$props();

	const cls = $derived(
		'inline-flex cursor-pointer items-center justify-center rounded-[2px] font-sans font-semibold no-underline ' +
			(variant === 'primary'
				? 'min-h-12 bg-accent px-[22px] text-[15px] text-bg hover:text-bg hover:brightness-110'
				: 'min-h-11 border border-ink bg-transparent px-4 text-[14px] text-ink hover:border-accent')
	);
</script>

{#if href}
	<a {href} class={cls}>{@render children()}</a>
{:else}
	<button type="button" class={cls} {...rest}>{@render children()}</button>
{/if}
