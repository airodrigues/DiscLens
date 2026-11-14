<script lang="ts">
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, localizeHref, setLocale, locales } from '#lib/paraglide/runtime.js';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import MonoLabel from '#lib/components/MonoLabel.svelte';
	import { intlLocale } from '#lib/format.js';
	import { relativeTime } from '#lib/time.js';

	let { data } = $props();

	let deleting = $state(false);
	let deleteFailed = $state(false);

	async function deleteAccount() {
		deleting = true;
		deleteFailed = false;
		try {
			const res = await fetch(resolve('/api/account'), { method: 'DELETE' });
			if (!res.ok) throw new Error('delete failed');
			window.location.assign(href('/'));
		} catch {
			deleteFailed = true;
			deleting = false;
		}
	}

	function switchTo(event: MouseEvent, locale: (typeof locales)[number]) {
		event.preventDefault();
		setLocale(locale);
	}

	const section = 'flex flex-col gap-3 border-t border-line py-6';
	const external = 'inline-flex min-h-11 items-center text-ink underline underline-offset-4';
</script>

<div class="flex max-w-[640px] flex-col">
	<h1 class="m-0 text-[32px] font-extrabold tracking-[-0.03em] lg:text-[56px] lg:leading-none">
		{m.page_settings()}
	</h1>

	<section data-testid="settings-account" aria-labelledby="settings-account-title" class="{section} mt-8">
		<h2 id="settings-account-title" class="m-0"><MonoLabel>{m.settings_account_label()}</MonoLabel></h2>
		<p class="m-0 text-[18px] font-semibold">{data.user?.username ?? ''}</p>
		<div>
			<a
				href={`https://www.discogs.com/user/${data.user?.username ?? ''}`}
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
			{data.lastSyncAt ? relativeTime(data.lastSyncAt, intlLocale(), m.time_now()) : m.sync_never()}
		</p>
		<div>
			<Button variant="primary" type="button" data-testid="sync-button">{m.sync_button()}</Button>
		</div>
		<div data-testid="sync-progress" hidden></div>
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

	<section data-testid="settings-session" aria-labelledby="settings-session-title" class={section}>
		<h2 id="settings-session-title" class="m-0"><MonoLabel>{m.settings_session_label()}</MonoLabel></h2>
		<form method="POST" action={href('/auth/logout')}>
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

	<footer data-testid="settings-footer" class="border-t border-line py-4 font-mono text-[12px] text-muted">
		{m.settings_footer()} ·
		<a
			href="https://www.discogs.com"
			target="_blank"
			rel="noopener"
			class="inline-flex min-h-11 items-center text-ink underline underline-offset-4">discogs.com</a
		>
	</footer>
</div>
