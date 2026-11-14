<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import type { CollectionItem } from '#lib/types.js';
	import Button from './Button.svelte';
	import CoverThumb from './CoverThumb.svelte';

	let { initial }: { initial: CollectionItem | null } = $props();

	let override = $state<CollectionItem | null>(null);
	// New data from the server (e.g. after a sync) replaces a locally picked record.
	let lastInitialId: number | null | undefined;
	$effect.pre(() => {
		const id = initial?.instanceId ?? null;
		if (lastInitialId !== undefined && id !== lastInitialId) override = null;
		lastInitialId = id;
	});
	const pick = $derived(override ?? initial);
	let busy = $state(false);
	let failed = $state(false);
	// The server-rendered button has no click handler until hydration; keep it disabled until mounted.
	let mounted = $state(false);
	$effect(() => {
		mounted = true;
	});

	async function another() {
		busy = true;
		failed = false;
		try {
			const res = await fetch(resolve('/api/random'));
			if (!res.ok) throw new Error(String(res.status));
			const next = (await res.json()) as CollectionItem | null;
			if (next) override = next;
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

<section aria-labelledby="pick-heading" class="flex min-w-0 flex-col gap-3 lg:w-[400px]">
	<h2 id="pick-heading" class="m-0 font-mono text-[12px] font-normal tracking-[0.08em] text-muted uppercase">
		{m.dash_pick_title()}
	</h2>
	{#if pick}
		<div class="flex items-start gap-4">
			<CoverThumb src={pick.thumb} size={104} seed={pick.id} />
			<div class="min-w-0 flex-1" aria-live="polite">
				<div data-testid="pick-title" class="text-[20px] leading-tight font-semibold">{pick.title}</div>
				<div class="mt-1 text-[14px] text-muted">{pick.artist}</div>
				<div class="mt-1 font-mono text-[12px] text-muted">
					{[pick.year, pick.formatText].filter(Boolean).join(' · ')}
				</div>
			</div>
		</div>
		<div>
			<Button variant="primary" onclick={another} disabled={busy || !mounted}>{m.dash_pick_again()}</Button>
		</div>
		{#if failed}<p role="alert" class="m-0 text-[14px] text-muted">{m.dash_pick_error()}</p>{/if}
	{:else}
		<p class="m-0 text-[14px] text-muted">{m.dash_pick_none()}</p>
	{/if}
</section>
