<script lang="ts">
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import DiscogsNotice from '#lib/components/DiscogsNotice.svelte';
	import { profileUrl } from '#lib/discogs-links.js';
	import { href, switchLocale } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, localizeHref, locales } from '#lib/paraglide/runtime.js';
	import { onMount } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import ReconnectNotice from '#lib/components/ReconnectNotice.svelte';
	import InstallHint from '#lib/components/InstallHint.svelte';
	import MonoLabel from '#lib/components/MonoLabel.svelte';
	import { codeExpired } from '#lib/device-code.js';
	import { intlLocale } from '#lib/format.js';
	import { clock } from '#lib/now.svelte.js';
	import { clearOfflineData } from '#lib/offline/client.js';
	import { startSync, stopSync, syncState } from '#lib/sync-driver.svelte.js';
	import { relativeTime } from '#lib/time.js';

	let { data } = $props();

	// Set when this page starts (or retries) a run; an automatic run from the layout also shows here while it runs
	// or when it ended in an error.
	let startedHere = $state(false);
	// The server-rendered button has no handler until hydration; keep it disabled until mounted.
	let mounted = $state(false);

	const running = $derived(syncState.status === 'running');
	const noToken = $derived(syncState.noToken);
	const progress = $derived(syncState.progress);
	const errorCode = $derived(syncState.errorCode);
	const barMax = $derived(syncState.barMax);
	const started = $derived((startedHere && !noToken) || running || syncState.status === 'error');

	function runSync() {
		startedHere = true;
		return startSync({ auto: false });
	}

	onMount(() => {
		mounted = true;
		const url = new URL(window.location.href);
		if (url.searchParams.get('sync') === '1') {
			url.searchParams.delete('sync');
			replaceState(url, {});
			void runSync();
		}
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

	let deviceCode = $state<string | null>(null);
	let deviceExpiresAt = $state<string | null>(null);
	// The code is hidden once it expires (shared clock, minute resolution): the server no longer accepts it.
	const deviceExpired = $derived(deviceExpiresAt !== null && codeExpired(deviceExpiresAt, clock.now));
	let deviceBusy = $state(false);
	let deviceFailed = $state(false);

	async function generateCode() {
		deviceBusy = true;
		deviceFailed = false;
		try {
			const res = await fetch(resolve('/api/device/code'), { method: 'POST' });
			if (!res.ok) throw new Error('code failed');
			const issued = (await res.json()) as { code: string; expiresAt: string };
			deviceCode = issued.code;
			deviceExpiresAt = issued.expiresAt;
		} catch {
			deviceFailed = true;
		}
		deviceBusy = false;
	}

	let confirmingSignOut = $state(false);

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
		{#if data.reconnectNeeded}
			<ReconnectNotice />
		{/if}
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

	<section data-testid="settings-badge" class={section}>
		<a href={href('/badge')} class="flex min-h-11 items-center justify-between gap-3 text-[15px] font-semibold text-ink no-underline hover:text-ink">
			{m.settings_badge()}
			<span aria-hidden="true" class="font-mono text-[12px] text-muted">→</span>
		</a>
	</section>

	<section id="install" data-testid="settings-install" aria-labelledby="settings-install-title" class={section}>
		<h2 id="settings-install-title" class="m-0"><MonoLabel>{m.install_title()}</MonoLabel></h2>
		<InstallHint variant="settings" />
	</section>

	<section data-testid="settings-device" aria-labelledby="settings-device-title" class={section}>
		<h2 id="settings-device-title" class="m-0"><MonoLabel>{m.device_title()}</MonoLabel></h2>
		<p class="m-0 text-[15px] text-muted">{m.device_hint()}</p>
		<div>
			<Button
				variant="outline"
				type="button"
				data-testid="device-generate"
				disabled={deviceBusy || !mounted}
				onclick={generateCode}>{m.device_generate()}</Button
			>
		</div>
		{#if deviceCode && deviceExpired}
			<p role="status" data-testid="device-expired" class="m-0 text-[15px] text-muted">{m.device_expired()}</p>
		{:else if deviceCode}
			<div class="flex flex-col gap-1" aria-live="polite">
				<MonoLabel>{m.device_code_label()}</MonoLabel>
				<p data-testid="device-code" class="m-0 font-mono text-[40px] leading-none font-medium tracking-[0.2em] text-ink">
					{deviceCode}
				</p>
				<p class="m-0 font-mono text-[12px] text-muted">{m.device_valid()}</p>
			</div>
		{/if}
		{#if deviceFailed}
			<p role="alert" data-testid="device-error" class="m-0 text-[15px] text-accent">{m.device_error()}</p>
		{/if}
	</section>

	<section data-testid="settings-session" aria-labelledby="settings-session-title" class={section}>
		<h2 id="settings-session-title" class="m-0"><MonoLabel>{m.settings_session_label()}</MonoLabel></h2>
		{#if !confirmingSignOut}
			<div>
				<Button variant="outline" type="button" onclick={() => (confirmingSignOut = true)}>{m.settings_sign_out()}</Button>
			</div>
		{:else}
			<p data-testid="signout-confirm" class="m-0 text-[15px]">{m.signout_confirm_text()}</p>
			<form method="POST" action={href('/auth/logout')} onsubmit={signOut} class="flex flex-wrap gap-3">
				<Button variant="outline" type="submit">{m.signout_confirm_action()}</Button>
				<Button variant="outline" type="button" onclick={() => (confirmingSignOut = false)}>{m.signout_cancel()}</Button>
			</form>
		{/if}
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
