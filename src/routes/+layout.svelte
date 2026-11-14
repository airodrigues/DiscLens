<script lang="ts">
	// Fonts are imported here (not via CSS @import) so Vite emits the woff2 files itself.
	import '@fontsource/archivo/400.css';
	import '@fontsource/archivo/500.css';
	import '@fontsource/archivo/600.css';
	import '@fontsource/archivo/800.css';
	import '@fontsource/ibm-plex-mono/400.css';
	import '@fontsource/ibm-plex-mono/500.css';
	import '../app.css';
	import { page } from '$app/state';
	import { basePath } from '#lib/i18n.js';
	import AppShell from '#lib/components/AppShell.svelte';
	import { deLocalizeHref } from '#lib/paraglide/runtime.js';

	let { data, children } = $props();

	// Marks the document once client code is running; e2e tests wait for it before typing into SSR forms.
	$effect(() => {
		document.documentElement.dataset.hydrated = '';
	});

	// '/disclens/en/dashboard' -> 'dashboard'
	const current = $derived(
		deLocalizeHref(page.url.pathname).slice(basePath().length).split('/').filter(Boolean)[0] ?? ''
	);
</script>

{#if data.user}
	<AppShell {current} lastSyncAt={data.lastSyncAt}>
		{@render children()}
	</AppShell>
{:else}
	{@render children()}
{/if}
