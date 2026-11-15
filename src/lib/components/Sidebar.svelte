<script lang="ts">
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { intlLocale } from '#lib/format.js';
	import { relativeTime } from '#lib/time.js';
	import Button from './Button.svelte';
	import Logo from './Logo.svelte';

	let { current, lastSyncAt }: { current: string; lastSyncAt: string | null } = $props();

	// null (never synced, or a date that does not parse) shows the "not synced yet" text.
	const ago = $derived(lastSyncAt ? relativeTime(lastSyncAt, intlLocale(), m.time_now()) : null);
	const items = $derived([
		{ key: 'dashboard', label: m.nav_dashboard() },
		{ key: 'collection', label: m.nav_collection() },
		{ key: 'wantlist', label: m.nav_wantlist() },
		{ key: 'deals', label: m.nav_deals() },
		{ key: 'dig', label: m.nav_dig() }
	]);
</script>

<div data-testid="sidebar-rail" class="hidden w-[264px] shrink-0 border-r border-line lg:block">
<nav
	aria-label={m.nav_main()}
	class="sticky top-0 flex h-screen h-dvh flex-col gap-10 overflow-y-auto px-7 py-8"
>
	<a href={href('/dashboard')} class="flex items-center gap-2.5 text-ink no-underline hover:text-ink">
		<Logo />
		<span class="text-[20px] font-extrabold tracking-[-0.02em]">DiscLens</span>
	</a>
	<div class="flex flex-col gap-1 text-[15px]">
		{#each items as item, i (item.key)}
			{@const active = current === item.key}
			<a
				href={href(`/${item.key}`)}
				aria-current={active ? 'page' : undefined}
				class="flex min-h-11 items-center gap-3.5 no-underline {active
					? 'font-semibold text-accent'
					: 'text-ink'}"
			>
				<span class="font-mono text-[12px] {active ? '' : 'text-muted'}">0{i + 1}</span>
				{item.label}
			</a>
		{/each}
	</div>
	<div class="mt-auto flex flex-col gap-3">
		<div class="font-mono text-[12px] leading-normal text-muted">
			{#if ago}
				{m.sync_done()}<br />{ago}
			{:else}
				{m.sync_never()}
			{/if}
		</div>
		<Button variant="outline" href={href('/settings')}>{m.sync_button()}</Button>
	</div>
</nav>
</div>
