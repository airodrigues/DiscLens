<script lang="ts">
	// Fonts are imported here (not via CSS @import) so Vite emits the woff2 files itself.
	import '@fontsource/archivo/400.css';
	import '@fontsource/archivo/500.css';
	import '@fontsource/archivo/600.css';
	import '@fontsource/archivo/800.css';
	import '@fontsource/ibm-plex-mono/400.css';
	import '@fontsource/ibm-plex-mono/500.css';
	import '../app.css';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { basePath } from '#lib/i18n.js';
	import { isFresh } from '#lib/freshness.js';
	import { startClock } from '#lib/now.svelte.js';
	import { startSync } from '#lib/sync-driver.svelte.js';
	import { startInstallCapture } from '#lib/install-prompt.svelte.js';
	import AppShell from '#lib/components/AppShell.svelte';
	import { deLocalizeHref } from '#lib/paraglide/runtime.js';
	import { cacheDigPage, clearOfflineData, refreshLibraryIfStale, registerServiceWorker } from '#lib/offline/client.js';

	let { data, children } = $props();

	// Marks the document once client code is running; e2e tests wait for it before typing into SSR forms.
	$effect(() => {
		document.documentElement.dataset.hydrated = '';
	});

	// Installable app: the worker (production only) and, for a logged-in user, the local copy of the library that
	// lets Garimpo answer offline. Both are best effort and silent.
	$effect(() => {
		registerServiceWorker();
	});
	// Kept at the root so a prompt captured on one screen survives client-side navigation.
	$effect(() => {
		startInstallCapture();
	});
	$effect(() => {
		const id = data.user?.id;
		// Logged out (landing page, expired or revoked session, a logout that skipped the settings handler):
		// nothing of the previous user may stay on this device.
		if (id === undefined) {
			void clearOfflineData();
			return;
		}
		void refreshLibraryIfStale(id);
		void cacheDigPage();
	});

	// Discogs data may not be shown once it is more than six hours old: a signed-in user whose last sync is older
	// (or missing) gets an automatic sync on load and whenever the tab becomes visible again, only while online.
	// startSync joins a run already in progress (same tab) and respects the cross-tab lock. The effect depends only on
	// being signed in (`signedIn`); user and lastSyncAt are read untracked, so the data reload that follows a finished
	// sync does not re-run the effect.
	const signedIn = $derived(!!data.user);
	const reconnectNeeded = $derived(!!data.reconnectNeeded);
	$effect(() => {
		if (!signedIn) return;
		const maybeSync = () => {
			if (untrack(() => data.user) && !untrack(() => reconnectNeeded) && navigator.onLine && !isFresh(untrack(() => data.lastSyncAt))) void startSync({ auto: true });
		};
		const onVisible = () => {
			if (document.visibilityState === 'visible') maybeSync();
		};
		maybeSync();
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	});
	// One shared clock re-evaluates every freshness decision while the tab stays open and visible. The same tick
	// repeats the auto-sync check (also retries after a crashed tab's cross-tab lock expires).
	$effect(() => {
		if (!signedIn) return;
		return startClock(() => {
			if (untrack(() => data.user) && !untrack(() => reconnectNeeded) && navigator.onLine && !isFresh(untrack(() => data.lastSyncAt))) void startSync({ auto: true });
		});
	});

	// '/disclens/en/dashboard' -> 'dashboard'
	const current = $derived(
		deLocalizeHref(page.url.pathname).slice(basePath().length).split('/').filter(Boolean)[0] ?? ''
	);
</script>

{#if data.user}
	<AppShell {current} lastSyncAt={data.lastSyncAt} badge={data.badge.badge} reconnectNeeded={data.reconnectNeeded}>
		{@render children()}
	</AppShell>
{:else}
	{@render children()}
{/if}
