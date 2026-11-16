<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Settings } from 'lucide-svelte';
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { Badge } from '#lib/types.js';
	import BottomBar from './BottomBar.svelte';
	import Logo from './Logo.svelte';
	import Sidebar from './Sidebar.svelte';
	import { syncState } from '#lib/sync-driver.svelte.js';
	import ReconnectNotice from './ReconnectNotice.svelte';
	import { reconnectLine } from '#lib/reconnect-line.svelte.js';

	let {
		current,
		lastSyncAt,
		badge = null,
		reconnectNeeded = false,
		children
	}: { current: string; lastSyncAt: string | null; badge?: Badge | null; reconnectNeeded?: boolean; children: Snippet } = $props();
</script>

<div class="flex min-h-screen flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] lg:flex-row">
	<Sidebar {current} {lastSyncAt} {badge} />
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
	<main class="relative flex min-w-0 flex-1 flex-col gap-10 px-5 pt-6 pb-10 lg:px-12 lg:pt-10 lg:pb-14">
		<!-- Sits in the padding above the page, out of the flow: it appearing or going away never moves the content. -->
		{#if syncState.status === 'running'}
			<p data-testid="sync-auto" role="status" class="absolute top-1.5 left-5 m-0 font-mono text-[12px] leading-4 text-muted lg:top-3 lg:left-12">{m.sync_auto()}</p>
		{/if}
		{#if reconnectNeeded && !reconnectLine.dismissed && current !== 'settings' && current !== 'dig'}
			<ReconnectNotice testid="reconnect-line" ondismiss={() => (reconnectLine.dismissed = true)} />
		{/if}
		{@render children()}
	</main>
	<BottomBar {current} />
</div>
