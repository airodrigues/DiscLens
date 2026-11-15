<script lang="ts">
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import DiscogsNotice from '#lib/components/DiscogsNotice.svelte';
	import { profileUrl } from '#lib/discogs-links.js';
	import { href, switchLocale } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, localizeHref, locales } from '#lib/paraglide/runtime.js';
	import { onMount } from 'svelte';
	import { invalidateAll, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import InstallHint from '#lib/components/InstallHint.svelte';
	import MonoLabel from '#lib/components/MonoLabel.svelte';
	import { intlLocale } from '#lib/format.js';
	import { clearOfflineData, refreshLibrary } from '#lib/offline/client.js';
	import { relativeTime } from '#lib/time.js';

	let { data } = $props();

	interface Progress {
		phase: 'folders' | 'collection' | 'wants' | 'value' | 'done';
		page: number;
		pages: number | null;
		error: string | null;
	}

	let running = $state(false);
	let started = $state(false);
	let noToken = $state(false);
	let progress = $state<Progress | null>(null);
	let errorCode = $state<string | null>(null);
	// Page counts learnt during the run, for the overall bar (calls done / calls expected).
	let collectionPages = $state<number | null>(null);
	let wantsPages = $state<number | null>(null);
	let barMax = $state(0);
	// The server-rendered button has no handler until hydration; keep it disabled until mounted.
	let mounted = $state(false);

	const BUSY_WAIT_MS = 1000;
	const BUSY_TRIES = 30;
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

	// Aborted when the user logs out, deletes the account or leaves the page: the loop then stops and ignores any
	// answer (a 401 caused by our own logout must never navigate to ?auth=expired).
	let syncAbort: AbortController | undefined;
	function stopSync() {
		syncAbort?.abort();
	}

	function record(p: Progress) {
		progress = p;
		if (p.phase === 'collection' && p.pages !== null) collectionPages = p.pages;
		if (p.phase === 'wants' && p.pages !== null) wantsPages = p.pages;
		if (p.phase === 'wants' && collectionPages === null) collectionPages = 1;
		// Completed calls: folders 1, collection pages, wants pages, value 1. Unknown counts count as 1 page.
		const c = collectionPages ?? 1;
		const w = wantsPages ?? 1;
		const total = 1 + c + w + 1;
		const done =
			p.phase === 'folders'
				? 0
				: p.phase === 'collection'
					? 1 + (p.page - 1)
					: p.phase === 'wants'
						? 1 + c + (p.page - 1)
						: p.phase === 'value'
							? 1 + c + w
							: total;
		barMax = Math.max(barMax, Math.round((done / total) * 100));
	}

	async function runSync() {
		syncAbort?.abort();
		const abort = (syncAbort = new AbortController());
		const stopped = () => abort.signal.aborted;
		running = true;
		started = true;
		if (!errorCode) {
			// A fresh run starts the bar over; a retry after an error keeps going from where it was.
			progress = null;
			collectionPages = null;
			wantsPages = null;
			barMax = 0;
		}
		errorCode = null;
		noToken = false;
		let busyTries = 0;
		try {
			for (;;) {
				const res = await fetch(resolve('/api/sync/step'), { method: 'POST', signal: abort.signal });
				if (stopped()) return;
				if (res.status === 401) {
					window.location.assign(`${href('/')}?auth=expired`);
					return;
				}
				if (res.status === 409) {
					const body = (await res.json().catch(() => ({}))) as { error?: string };
					if (stopped()) return;
					if (body.error === 'no_token') {
						noToken = true;
						started = false;
						return;
					}
					// busy: another step (another tab) is running; wait and ask again.
					if (++busyTries > BUSY_TRIES) throw new Error('busy');
					await sleep(BUSY_WAIT_MS);
					if (stopped()) return;
					continue;
				}
				if (!res.ok) throw new Error(String(res.status));
				const p = (await res.json()) as Progress;
				if (stopped()) return;
				record(p);
				if (p.error) {
					errorCode = p.error;
					return;
				}
				if (p.phase === 'done') {
					// The sync is complete; failing to refresh the page data must not look like a sync error.
					await invalidateAll().catch(() => {});
					// Garimpo's offline copy follows every completed sync.
					await refreshLibrary();
					return;
				}
			}
		} catch {
			if (!stopped()) errorCode = 'unknown';
		} finally {
			if (syncAbort === abort) running = false;
		}
	}

	onMount(() => {
		mounted = true;
		const url = new URL(window.location.href);
		if (url.searchParams.get('sync') === '1') {
			url.searchParams.delete('sync');
			replaceState(url, {});
			void runSync();
		}
		return stopSync;
	});

	const statusText = $derived.by(() => {
		if (errorCode === 'rate_limited') return m.sync_error_rate_limited();
		if (errorCode === 'discogs_unavailable') return m.sync_error_unavailable();
		if (errorCode) return m.sync_error_generic();
		const p = progress;
		if (!p) return m.sync_phase_folders();
		const known = p.pages !== null && p.pages > 0;
		switch (p.phase) {
			case 'folders':
				return m.sync_phase_folders();
			case 'collection':
				return known
					? m.sync_phase_collection_page({ page: p.page, pages: p.pages! })
					: m.sync_phase_collection();
			case 'wants':
				return known ? m.sync_phase_wants_page({ page: p.page, pages: p.pages! }) : m.sync_phase_wants();
			case 'value':
				return m.sync_phase_value();
			default:
				return m.sync_complete();
		}
	});

	let deleting = $state(false);
	let deleteFailed = $state(false);

	async function deleteAccount() {
		deleting = true;
		deleteFailed = false;
		try {
			const res = await fetch(resolve('/api/account'), { method: 'DELETE' });
			if (!res.ok) throw new Error('delete failed');
			// Only a successful delete ends the sync; a failed one leaves it running.
			stopSync();
			await clearOfflineData();
			window.location.assign(href('/'));
		} catch {
			deleteFailed = true;
			deleting = false;
		}
	}

	// The page caches and the local library hold the user's data: they go before the session does.
	let signingOut = false;
	async function signOut(event: SubmitEvent) {
		if (signingOut) return;
		event.preventDefault();
		signingOut = true;
		stopSync();
		const form = event.currentTarget as HTMLFormElement;
		await clearOfflineData();
		form.submit();
	}

	function switchTo(event: MouseEvent, locale: (typeof locales)[number]) {
		event.preventDefault();
		switchLocale(locale);
	}

	const section = 'flex flex-col gap-3 border-t border-line py-6';
	const external = 'inline-flex min-h-11 items-center text-ink underline underline-offset-4';
</script>

<svelte:head><title>{m.page_settings()} · DiscLens</title></svelte:head>

<div class="flex max-w-[640px] flex-col">
	<h1 class="m-0 text-[32px] font-extrabold tracking-[-0.03em] lg:text-[56px] lg:leading-none">
		{m.page_settings()}
	</h1>

	<section data-testid="settings-account" aria-labelledby="settings-account-title" class="{section} mt-8">
		<h2 id="settings-account-title" class="m-0"><MonoLabel>{m.settings_account_label()}</MonoLabel></h2>
		<p class="m-0 text-[18px] font-semibold">{data.user?.username ?? ''}</p>
		<div>
			<a
				href={`https://www.discogs.com/user/${encodeURIComponent(data.user?.username ?? '')}`}
				target="_blank"
				rel="noopener"
				class={external}>{m.settings_profile_link()}</a
			>
		</div>
	</section>

	<section data-testid="settings-sync" aria-labelledby="settings-sync-title" class={section}>
		<h2 id="settings-sync-title" class="m-0"><MonoLabel>{m.settings_sync_label()}</MonoLabel></h2>
		<p class="m-0 text-[15px]">
			<span class="text-muted">{m.settings_last_sync()}:</span>
			{(data.lastSyncAt ? relativeTime(data.lastSyncAt, intlLocale(), m.time_now()) : null) ?? m.sync_never()}
		</p>
		<div>
			<Button
				variant="primary"
				type="button"
				data-testid="sync-button"
				disabled={running || !mounted}
				onclick={runSync}>{running ? m.sync_running() : m.sync_button()}</Button
			>
		</div>
		{#if noToken}
			<p data-testid="sync-no-token" role="status" class="m-0 text-[15px] text-muted">{m.sync_no_token()}</p>
		{/if}
		<div data-testid="sync-progress" hidden={!started} class="flex flex-col gap-2">
			<div
				role="progressbar"
				aria-label={m.sync_progress_label()}
				aria-valuemin="0"
				aria-valuemax="100"
				aria-valuenow={barMax}
				class="h-[2px] w-full bg-line"
			>
				<div class="h-full bg-accent transition-[width] duration-300" style:width="{barMax}%"></div>
			</div>
			<p data-testid="sync-status" aria-live="polite" class="m-0 font-mono text-[12px] text-muted">
				{statusText}
			</p>
			{#if errorCode}
				<div>
					<Button variant="outline" type="button" data-testid="sync-retry" disabled={running} onclick={runSync}
						>{m.sync_retry()}</Button
					>
				</div>
			{/if}
		</div>
	</section>

	<section data-testid="settings-language" aria-labelledby="settings-language-title" class={section}>
		<h2 id="settings-language-title" class="m-0"><MonoLabel>{m.language()}</MonoLabel></h2>
		<nav aria-label={m.language()} class="flex gap-2 font-mono text-[12px]">
			{#each locales as locale (locale)}
				<a
					href={localizeHref(page.url.pathname, { locale })}
					hreflang={locale}
					aria-current={getLocale() === locale ? 'true' : undefined}
					onclick={(e) => switchTo(e, locale)}
					class="flex min-h-11 min-w-11 items-center justify-center uppercase {getLocale() ===
					locale
						? 'text-accent underline underline-offset-4'
						: 'text-ink no-underline'}"
				>
					{locale}
				</a>
			{/each}
		</nav>
	</section>

	<section id="install" data-testid="settings-install" aria-labelledby="settings-install-title" class={section}>
		<h2 id="settings-install-title" class="m-0"><MonoLabel>{m.install_title()}</MonoLabel></h2>
		<InstallHint variant="settings" />
	</section>

	<section data-testid="settings-session" aria-labelledby="settings-session-title" class={section}>
		<h2 id="settings-session-title" class="m-0"><MonoLabel>{m.settings_session_label()}</MonoLabel></h2>
		<form method="POST" action={href('/auth/logout')} onsubmit={signOut}>
			<Button variant="outline" type="submit">{m.settings_sign_out()}</Button>
		</form>
	</section>

	<section data-testid="settings-danger" aria-labelledby="settings-danger-title" class={section}>
		<h2 id="settings-danger-title" class="m-0"><MonoLabel>{m.settings_danger_title()}</MonoLabel></h2>
		<p class="m-0 text-[15px] text-muted">{m.settings_danger_body()}</p>
		<details>
			<summary
				class="flex min-h-11 cursor-pointer items-center text-[15px] font-medium text-ink underline underline-offset-4"
				>{m.settings_danger_summary()}</summary
			>
			<div class="mt-3 flex flex-col items-start gap-3">
				<p class="m-0 text-[15px]">{m.settings_danger_confirm()}</p>
				<button
					type="button"
					data-testid="delete-account"
					disabled={deleting}
					onclick={deleteAccount}
					class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-[2px] border border-ink bg-transparent px-4 font-sans text-[14px] font-semibold text-ink disabled:cursor-not-allowed disabled:opacity-50"
					>{m.settings_danger_action()}</button
				>
				{#if deleteFailed}
					<p role="alert" data-testid="delete-error" class="m-0 text-[15px] text-accent">{m.settings_danger_error()}</p>
				{/if}
			</div>
		</details>
	</section>

	<footer data-testid="settings-footer" class="flex flex-col gap-2 border-t border-line py-4">
		<DiscogsAttribution href={profileUrl(data.user?.username ?? '')} class="self-start" />
		<DiscogsNotice />
	</footer>
</div>
