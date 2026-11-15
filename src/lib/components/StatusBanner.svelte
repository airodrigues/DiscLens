<script lang="ts">
	import { Check, Heart } from 'lucide-svelte';
	import type { MatchStatus } from '#lib/match.js';
	import { m } from '#lib/paraglide/messages.js';

	let { status, compact = false }: { status: MatchStatus; compact?: boolean } = $props();

	const tag = 'inline-flex items-center gap-1.5 rounded-[2px] px-2 py-1 font-mono text-[12px]';
	const band = 'flex items-center gap-2.5 px-3.5 py-3 text-[16px] font-extrabold tracking-[0.02em] uppercase';
</script>

{#if status === 'want'}
	{#if compact}
		<span class="{tag} bg-accent text-bg">
			<Heart size={12} fill="currentColor" stroke="currentColor" aria-hidden="true" />
			{m.status_want()}
		</span>
	{:else}
		<div class="{band} border border-transparent bg-accent text-bg">
			<Heart size={20} fill="currentColor" stroke="currentColor" aria-hidden="true" />
			{m.status_want()}
		</div>
	{/if}
{:else if status === 'want-other'}
	<!-- Outlined in accent: distinct from the filled "want" form. -->
	{#if compact}
		<span class="{tag} border border-accent text-accent">
			<Heart size={12} aria-hidden="true" />
			{m.status_want_other()}
		</span>
	{:else}
		<div class="{band} border border-accent text-accent">
			<Heart size={20} aria-hidden="true" />
			{m.status_want_other()}
		</div>
	{/if}
{:else if status === 'have'}
	<!-- Filled in ink: distinct from the filled accent "want" by hue and from "have-other" by fill. -->
	{#if compact}
		<span class="{tag} border border-ink text-ink">
			<Check size={12} strokeWidth={3} aria-hidden="true" />
			{m.status_have()}
		</span>
	{:else}
		<div class="{band} border border-transparent bg-ink text-bg">
			<Check size={20} strokeWidth={3} aria-hidden="true" />
			{m.status_have()}
		</div>
	{/if}
{:else if status === 'have-other'}
	{#if compact}
		<span class="{tag} border border-ink text-ink">
			<Check size={12} strokeWidth={3} aria-hidden="true" />
			{m.status_have_other()}
		</span>
	{:else}
		<div class="{band} border border-ink text-ink">
			<Check size={20} strokeWidth={3} aria-hidden="true" />
			{m.status_have_other()}
		</div>
	{/if}
{/if}
