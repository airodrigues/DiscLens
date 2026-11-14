<script lang="ts">
	import { ChartColumn, Heart, Library, Search } from 'lucide-svelte';
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';

	let { current }: { current: string } = $props();

	const items = $derived([
		{ key: 'collection', label: m.nav_collection(), icon: Library },
		{ key: 'wantlist', label: m.nav_wantlist(), icon: Heart },
		{ key: 'dig', label: m.nav_dig(), icon: Search },
		{ key: 'dashboard', label: m.nav_stats(), icon: ChartColumn }
	]);
</script>

<nav
	data-testid="bottom-bar"
	aria-label={m.nav_main()}
	class="sticky bottom-0 z-10 grid grid-cols-4 border-t border-line bg-bg px-2 pt-1.5 pb-[max(14px,env(safe-area-inset-bottom))] lg:hidden"
>
	{#each items as item (item.key)}
		{@const active = current === item.key}
		<a
			href={href(`/${item.key}`)}
			aria-current={active ? 'page' : undefined}
			class="flex min-h-14 flex-col items-center justify-center gap-1 text-[12px] no-underline {active
				? 'font-semibold text-accent'
				: 'text-muted'}"
		>
			<item.icon size={22} strokeWidth={1.8} aria-hidden="true" />
			{item.label}
		</a>
	{/each}
</nav>
