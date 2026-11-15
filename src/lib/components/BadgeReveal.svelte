<script lang="ts">
	import { onMount } from 'svelte';
	import Badge from '#lib/components/Badge.svelte';
	import { genreArt } from '#lib/badge/genres.js';
	import { intlLocale } from '#lib/format.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { Badge as BadgeData } from '#lib/types.js';

	// Full-screen celebration of a new collection genre badge (docs/design/mockups/selo/Animacao.dc.html).
	// Ends by itself (last animation + 1.2 s hold), on click/tap anywhere, Esc or "Pular". Reduced motion: a 0.5 s fade only.
	let { badge, onclose }: { badge: BadgeData; onclose: () => void } = $props();

	const art = $derived(genreArt(badge.genre));
	let dialog: HTMLDivElement | undefined = $state();
	let skip: HTMLButtonElement | undefined = $state();
	let closed = false;

	function close() {
		if (closed) return;
		closed = true;
		onclose();
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
		} else if (event.key === 'Tab') {
			// The dialog is modal and its only control is "Pular": keep Tab inside it.
			event.preventDefault();
			skip?.focus();
		}
	}

	onMount(() => {
		const previous = document.activeElement as HTMLElement | null;
		dialog?.focus();
		// Close 1.2 s after the last animation of the stage ends (read from the DOM, so no per-genre table to keep).
		// Reduced motion only has the 0.5 s stage fade. A cap protects against an animation that never reports.
		let timer: ReturnType<typeof setTimeout> | undefined;
		const hold = () => {
			timer = setTimeout(close, 1200);
		};
		const cap = setTimeout(close, 10000);
		const frame = requestAnimationFrame(() => {
			const running = (dialog?.getAnimations({ subtree: true }) ?? []).filter((a) => {
				const t = a.effect?.getComputedTiming().endTime;
				return typeof t === 'number' && Number.isFinite(t);
			});
			Promise.allSettled(running.map((a) => a.finished)).then(hold);
		});
		// Lock page scroll behind the overlay; always restored on cleanup (close or navigation).
		const { overflow } = document.documentElement.style;
		document.documentElement.style.overflow = 'hidden';
		const bodyOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
			clearTimeout(cap);
			document.documentElement.style.overflow = overflow;
			document.body.style.overflow = bodyOverflow;
			if (previous && previous.isConnected) previous.focus();
		};
	});
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
	bind:this={dialog}
	role="dialog"
	aria-modal="true"
	aria-label={m.reveal_aria({ genre: badge.genre })}
	tabindex="-1"
	data-testid="badge-reveal"
	class="reveal fixed inset-0 z-[100] flex flex-col items-center justify-center gap-[18px] bg-bg p-6 outline-none"
	onclick={close}
>
	<button
		bind:this={skip}
		type="button"
		class="absolute top-3 right-3 min-h-11 min-w-16 cursor-pointer rounded-[2px] border border-bar bg-transparent px-3.5 text-[14px] font-semibold text-ink"
		onclick={(e) => {
			e.stopPropagation();
			close();
		}}>{m.reveal_skip()}</button
	>
	<div class="font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{m.reveal_eyebrow()}</div>
	<Badge genre={badge.genre} size={220} discClass="d-{art.slug}" labelClass="a-label" />
	<div
		data-testid="reveal-name"
		class="n-{art.slug} text-center text-[44px] leading-none font-extrabold tracking-[-0.03em]"
	>
		{badge.genre}
	</div>
	<div class="a-stats flex flex-col items-center gap-2">
		<span aria-hidden="true" class="h-[3px] w-10" style="background: {art.color}"></span>
		<div class="text-[16px]">
			{m.badge_summary({ percent: badge.percent, total: badge.total.toLocaleString(intlLocale()) })}
		</div>
		{#if badge.styles.length}
			<div class="text-center font-mono text-[12px] text-muted">{badge.styles.join(' · ')}</div>
		{/if}
	</div>
</div>

<style>
	@keyframes spin{0%{transform:rotate(-600deg) scale(.55);opacity:0}12%{opacity:1}100%{transform:rotate(0) scale(1);opacity:1}}
	@keyframes labelIn{0%{transform:scale(0) rotate(-30deg)}100%{transform:scale(1) rotate(0)}}
	@keyframes nameIn{0%{opacity:0;transform:translateY(14px)}100%{opacity:1;transform:none}}
	@keyframes fadeIn{from{opacity:0}to{opacity:1}}
	@keyframes shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-7px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(2px)}}
	@keyframes thump{0%{transform:scale(1)}40%{transform:scale(1.06)}100%{transform:scale(1)}}
	@keyframes clave{0%{transform:scale(1)}6%{transform:scale(1.09)}18%{transform:scale(1)}37.5%{transform:scale(1)}43%{transform:scale(1.09)}55%{transform:scale(1)}75%{transform:scale(1)}81%{transform:scale(1.12)}100%{transform:scale(1)}}
	@keyframes sway{0%,100%{transform:rotate(0)}25%{transform:rotate(-6deg)}75%{transform:rotate(6deg)}}
	@keyframes swingIn{0%{opacity:0;transform:translateX(-24px)}60%{opacity:1;transform:translateX(6px)}100%{opacity:1;transform:none}}
	@keyframes pulse{0%{transform:scale(1.06)}12.5%{transform:scale(1)}25%{transform:scale(1.06)}37.5%{transform:scale(1)}50%{transform:scale(1.06)}62.5%{transform:scale(1)}75%{transform:scale(1.06)}87.5%{transform:scale(1)}100%{transform:scale(1)}}
	@keyframes bounce{0%,100%{transform:translateY(0)}20%{transform:translateY(-10px)}40%{transform:translateY(0)}60%{transform:translateY(-5px)}80%{transform:translateY(0)}}
	@keyframes scratch{0%{transform:rotate(0)}25%{transform:rotate(-50deg)}50%{transform:rotate(25deg)}75%{transform:rotate(-20deg)}100%{transform:rotate(0)}}
	@keyframes popIn{0%{opacity:0;transform:scale(.4)}100%{opacity:1;transform:scale(1)}}
	@keyframes skank{0%,50%,100%{transform:translateY(0)}25%,75%{transform:translateY(-6px)}}
	@keyframes bend{0%,100%{transform:skewX(0)}50%{transform:skewX(-14deg)}}
	@keyframes rock3{0%,100%{transform:rotate(0)}33%{transform:rotate(-3deg)}66%{transform:rotate(3deg)}}
	@keyframes spot{0%,100%{text-shadow:0 0 0 rgba(241,237,228,0)}50%{text-shadow:0 0 28px rgba(241,237,228,.85)}}
	@keyframes march{0%{transform:translateY(0)}25%{transform:translateY(-5px)}50%{transform:translateY(0)}75%{transform:translateY(-5px)}100%{transform:translateY(0)}}
	@keyframes hopIn{0%{opacity:0;transform:translateY(20px)}40%{opacity:1;transform:translateY(-14px)}60%{transform:translateY(0)}80%{transform:translateY(-6px)}100%{transform:translateY(0)}}
	@keyframes noise{0%{opacity:0}20%{opacity:.6}35%{opacity:.2}50%{opacity:.9}65%{opacity:.4}80%{opacity:1}100%{opacity:1}}

	/* Reduced motion: none of the per-genre motion, only a 0.5 s fade of the whole stage. */
	@media (prefers-reduced-motion: reduce) {
		.reveal { animation: fadeIn .5s ease-out both; }
	}
	@media (prefers-reduced-motion: no-preference) {
	:global(.reveal .a-label){animation:labelIn .55s .95s cubic-bezier(.3,1.5,.5,1) both}
	:global(.reveal .a-stats){animation:fadeIn .4s 2s ease-out both}
	:global(.reveal .d-rock){animation:spin 1.3s cubic-bezier(.2,.9,.2,1) both,thump .3s 1.3s ease-out}
	:global(.reveal .n-rock){animation:nameIn .35s 1.4s cubic-bezier(.2,1.6,.4,1) both,shake .4s 1.75s linear}
	:global(.reveal .d-latin){animation:spin 1.5s cubic-bezier(.15,.7,.3,1) both,sway 1s 1.5s ease-in-out}
	:global(.reveal .n-latin){animation:nameIn .4s 1.45s ease-out both,clave 1s 1.85s ease-out}
	:global(.reveal .d-jazz){animation:spin 1.7s cubic-bezier(.5,.1,.2,1) both}
	:global(.reveal .n-jazz){animation:swingIn .7s 1.5s cubic-bezier(.6,0,.2,1.3) both}
	:global(.reveal .d-electronic){animation:spin 1.2s linear both,pulse 1s 1.2s linear}
	:global(.reveal .n-electronic){animation:nameIn .3s 1.4s steps(3) both,pulse 1s 1.7s linear}
	:global(.reveal .d-funk){animation:spin 1.5s cubic-bezier(.15,.7,.3,1) both,bounce .9s 1.5s ease-in-out}
	:global(.reveal .n-funk){animation:nameIn .4s 1.45s ease-out both,bounce .9s 1.85s ease-in-out}
	:global(.reveal .d-hiphop){animation:spin 1.2s cubic-bezier(.15,.7,.3,1) both,scratch .7s 1.2s ease-in-out}
	:global(.reveal .n-hiphop){animation:nameIn .25s 1.9s steps(2) both}
	:global(.reveal .d-pop){animation:spin 1.4s cubic-bezier(.3,1.4,.5,1) both}
	:global(.reveal .n-pop){animation:popIn .6s 1.45s cubic-bezier(.3,1.8,.5,1) both}
	:global(.reveal .d-classical){animation:spin 2s cubic-bezier(.4,0,.2,1) both}
	:global(.reveal .n-classical){animation:nameIn 1s 1.6s ease-in-out both}
	:global(.reveal .d-reggae){animation:spin 1.8s cubic-bezier(.2,.6,.3,1) both}
	:global(.reveal .n-reggae){animation:nameIn .5s 1.45s ease-out both,skank 1.2s 1.95s ease-in-out}
	:global(.reveal .d-blues){animation:spin 1.9s cubic-bezier(.3,.5,.2,1) both}
	:global(.reveal .n-blues){animation:nameIn .6s 1.5s ease-out both,bend .9s 2.1s ease-in-out}
	:global(.reveal .d-folk){animation:spin 1.6s cubic-bezier(.2,.6,.3,1) both,sway 1.2s 1.6s ease-in-out}
	:global(.reveal .n-folk){animation:nameIn .5s 1.45s ease-out both,rock3 1.2s 1.95s ease-in-out}
	:global(.reveal .d-stage){animation:spin 1.5s cubic-bezier(.15,.7,.3,1) both}
	:global(.reveal .n-stage){animation:nameIn .5s 1.45s ease-out both,spot 1s 1.9s ease-in-out}
	:global(.reveal .d-brass){animation:spin 1.4s steps(12) both}
	:global(.reveal .n-brass){animation:nameIn .3s 1.45s steps(2) both,march 1s 1.75s steps(4)}
	:global(.reveal .d-children){animation:spin 1.4s cubic-bezier(.3,1.5,.5,1) both}
	:global(.reveal .n-children){animation:hopIn .7s 1.45s ease-out both}
	:global(.reveal .d-nonmusic){animation:spin 1.6s linear both}
	:global(.reveal .n-nonmusic){animation:noise .8s 1.45s steps(8) both}
	}
</style>
