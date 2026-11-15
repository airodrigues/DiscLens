<script lang="ts">
	import { onMount } from 'svelte';
	import { EllipsisVertical, Share, X } from 'lucide-svelte';
	import { href } from '#lib/i18n.js';
	import { installMode, type InstallMode } from '#lib/install.js';
	import { m } from '#lib/paraglide/messages.js';

	interface InstallPromptEvent extends Event {
		prompt(): Promise<void>;
		userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
	}

	let { variant }: { variant: 'settings' | 'strip' } = $props();

	const DISMISS_KEY = 'dl_install_hint_dismissed';

	let mounted = $state(false);
	let mode = $state<InstallMode>('desktop');
	let dismissed = $state(false);
	let deferred: InstallPromptEvent | null = null;

	function compute() {
		let standalone = false;
		try {
			standalone =
				window.matchMedia('(display-mode: standalone)').matches ||
				(navigator as Navigator & { standalone?: boolean }).standalone === true;
		} catch {
			// matchMedia unavailable: treat as not installed.
		}
		mode = installMode({
			userAgent: navigator.userAgent,
			standalone,
			hasPrompt: deferred !== null,
			maxTouchPoints: navigator.maxTouchPoints ?? 0
		});
	}

	onMount(() => {
		try {
			dismissed = localStorage.getItem(DISMISS_KEY) === '1';
		} catch {
			// private mode: stays visible.
		}
		const onPrompt = (e: Event) => {
			e.preventDefault();
			deferred = e as InstallPromptEvent;
			compute();
		};
		const onInstalled = () => {
			deferred = null;
			mode = 'installed';
		};
		window.addEventListener('beforeinstallprompt', onPrompt);
		window.addEventListener('appinstalled', onInstalled);
		compute();
		mounted = true;
		return () => {
			window.removeEventListener('beforeinstallprompt', onPrompt);
			window.removeEventListener('appinstalled', onInstalled);
		};
	});

	async function install() {
		const ev = deferred;
		if (!ev) return;
		try {
			await ev.prompt();
			const choice = await ev.userChoice;
			if (choice.outcome === 'accepted') {
				deferred = null;
				mode = 'installed';
			}
		} catch {
			// the prompt can only be used once; ignore.
		}
	}

	function dismiss() {
		dismissed = true;
		try {
			localStorage.setItem(DISMISS_KEY, '1');
		} catch {
			// private mode: hidden for this visit only.
		}
	}

	const textLink = 'inline-flex min-h-11 items-center text-ink underline underline-offset-4';
</script>

{#if mounted}
	{#if variant === 'settings'}
		{#if mode === 'installed'}
			<p class="m-0 text-[15px]">{m.install_done()}</p>
		{:else if mode === 'desktop'}
			<p class="m-0 text-[15px]">{m.install_desktop()}</p>
		{:else}
			<p class="m-0 text-[15px]">{m.install_body()}</p>
			{#if mode === 'prompt'}
				<div>
					<button
						type="button"
						onclick={install}
						class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-[2px] border-0 bg-accent px-[22px] font-sans text-[15px] font-semibold text-bg hover:brightness-110"
					>
						{m.install_action()}
					</button>
				</div>
			{:else if mode === 'ios'}
				<ol class="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[15px]">
					<li>
						{m.install_ios_step1()}
						<Share size={16} strokeWidth={2} aria-hidden="true" class="inline align-text-bottom" />
					</li>
					<li>{m.install_ios_step2()}</li>
					<li>{m.install_ios_step3()}</li>
				</ol>
			{:else}
				<ol class="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[15px]">
					<li>
						{m.install_android_step1()}
						<EllipsisVertical size={16} strokeWidth={2} aria-hidden="true" class="inline align-text-bottom" />
					</li>
					<li>{m.install_android_step2()}</li>
				</ol>
			{/if}
		{/if}
	{:else if !dismissed && (mode === 'prompt' || mode === 'ios' || mode === 'android-manual')}
		<div
			data-testid="install-strip"
			class="flex items-center justify-between gap-2 border-y border-line font-mono text-[12px] text-muted"
		>
			<span class="min-w-0 py-2">{m.install_strip()}</span>
			<span class="flex shrink-0 items-center">
				{#if mode === 'prompt'}
					<button
						type="button"
						onclick={install}
						class="{textLink} cursor-pointer border-0 bg-transparent p-0 font-mono text-[12px]"
					>
						{m.install_action()}
					</button>
				{:else}
					<a href={href('/settings#install')} class={textLink}>{m.install_how()}</a>
				{/if}
				<button
					type="button"
					onclick={dismiss}
					aria-label={m.install_dismiss()}
					class="inline-flex h-11 w-11 cursor-pointer items-center justify-center border-0 bg-transparent text-muted"
				>
					<X size={16} strokeWidth={2} aria-hidden="true" />
				</button>
			</span>
		</div>
	{/if}
{/if}
