<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { finishLogin } from '#lib/login-flow.js';
	import { m } from '#lib/paraglide/messages.js';

	onMount(() => {
		void finishLogin(new URLSearchParams(page.url.search));
	});
</script>

<svelte:head><title>{m.login_connecting()} · DiscLens</title></svelte:head>

<section class="mx-auto flex w-full max-w-[720px] flex-col justify-center gap-6 px-5 py-10">
	<p class="m-0 text-[16px] text-muted" role="status">{m.login_connecting()}</p>
</section>
