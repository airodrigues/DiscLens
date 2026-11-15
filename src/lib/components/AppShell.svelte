<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Settings } from 'lucide-svelte';
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import BottomBar from './BottomBar.svelte';
	import Logo from './Logo.svelte';
	import Sidebar from './Sidebar.svelte';
	import { syncState } from '#lib/sync-driver.svelte.js';

	let {
		current,
		lastSyncAt,
		children
	}: { current: string; lastSyncAt: string | null; children: Snippet } = $props();
</script>

<div class="flex min-h-screen flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] lg:flex-row">
	<Sidebar {current} {lastSyncAt} />
	<header class="flex items-center justify-between px-5 pt-4 lg:hidden">
		<a href={href('/dashboard')} class="flex items-center gap-2.5 text-ink no-underline hover:text-ink">
			<Logo />
			<span class="text-[20px] font-extrabold tracking-[-0.02em]">DiscLens</span>
		</a>
		<a
			href={href('/settings')}
			aria-label={m.nav_settings()}
			class="flex h-11 w-11 items-center justify-center text-ink"
		>
			<Settings size={22} strokeWidth={1.8} aria-hidden="true" />
		</a>
	</header>
	<main class="flex min-w-0 flex-1 flex-col gap-10 px-5 pt-6 pb-10 lg:px-12 lg:pt-10 lg:pb-14">
		{#if syncState.status === 'running' && syncState.auto}
			<p data-testid="sync-auto" role="status" class="m-0 -mb-6 font-mono text-[12px] text-muted">{m.sync_auto()}</p>
		{/if}
		{@render children()}
	</main>
	<BottomBar {current} />
</div>
