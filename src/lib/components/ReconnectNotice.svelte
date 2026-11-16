<script lang="ts">
	// Shown when Discogs refused the account's token: the session and the history stay, and the normal login swaps a new
	// token into this same account. The button runs that login (it leaves for Discogs and comes back signed in).
	import { startLogin } from '#lib/login-flow.js';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './Button.svelte';

	let { ondismiss, testid = 'reconnect-notice' }: { ondismiss?: () => void; testid?: string } = $props();
	let starting = $state(false);

	function reconnect() {
		starting = true;
		void startLogin();
	}
</script>

<div data-testid={testid} role="alert" class="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-line py-3">
	<p class="m-0 min-w-0 flex-1 basis-56 text-[15px]">{m.reconnect_message()}</p>
	<Button variant="outline" data-testid="reconnect-button" disabled={starting} onclick={reconnect}>{m.reconnect_button()}</Button>
	{#if ondismiss}
		<button
			type="button"
			data-testid="reconnect-dismiss"
			class="min-h-11 cursor-pointer border-0 bg-transparent px-2 font-sans text-[14px] text-muted underline hover:text-ink"
			onclick={ondismiss}>{m.reconnect_dismiss()}</button
		>
	{/if}
</div>
