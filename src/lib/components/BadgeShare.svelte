<script lang="ts">
	import { onDestroy } from 'svelte';
	import { genreArt } from '#lib/badge/genres.js';
	import { renderBadgeImage } from '#lib/badge/image.js';
	import type { ShareFormat, ShareText } from '#lib/badge/layout.js';
	import { intlLocale } from '#lib/format.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { Badge } from '#lib/types.js';

	// Share controls for the badge (docs/design/mockups/selo/Compartilhar.dc.html). The images are drawn in the browser
	// and never leave the device. Both formats are pre-generated so navigator.share can run synchronously in the tap
	// (iOS requires it); without file sharing the image downloads instead.
	let { badge, username }: { badge: Badge; username: string } = $props();

	let format = $state<ShareFormat>('square');
	let showUser = $state(false);
	let files = $state<Partial<Record<ShareFormat, { file: File; url: string }>>>({});
	let failed = $state(false);
	let busy = $state(true);
	let token = 0;

	const slug = $derived(genreArt(badge.genre).slug);
	const current = $derived(files[format]);
	const ready = $derived(!busy && !!files.square && !!files.stories);

	const text = (): ShareText => ({
		eyebrow: m.share_eyebrow(),
		genre: badge.genre,
		stat: m.badge_summary({ percent: badge.percent, total: badge.total.toLocaleString(intlLocale()) }),
		styles: badge.styles.join(' · '),
		user: showUser ? `@${username}` : null,
		attribution: m.attribution_data(),
		brand: 'DiscLens',
		footer: 'toolcraftweb.com/disclens'
	});

	function release(map: typeof files) {
		for (const f of Object.values(map)) if (f) URL.revokeObjectURL(f.url);
	}

	async function generate() {
		const mine = ++token;
		const t = text();
		const key = slug;
		failed = false;
		busy = true;
		try {
			const formats: ShareFormat[] = ['square', 'stories'];
			const blobs = await Promise.all(formats.map((f) => renderBadgeImage({ badge, text: t, format: f })));
			if (mine !== token) return;
			const next: typeof files = {};
			formats.forEach((f, i) => {
				const file = new File([blobs[i]], `disclens-selo-${key}-${f}.png`, { type: 'image/png' });
				next[f] = { file, url: URL.createObjectURL(file) };
			});
			release(files);
			files = next;
			busy = false;
		} catch {
			if (mine === token) {
				failed = true;
				busy = false;
			}
		}
	}

	// Regenerates on mount and whenever the checkbox (or the badge) changes.
	$effect(() => {
		void showUser;
		void badge;
		generate();
	});

	onDestroy(() => {
		token++;
		release(files);
	});

	function download() {
		if (!current || busy) return;
		const a = document.createElement('a');
		a.href = current.url;
		a.download = current.file.name;
		document.body.appendChild(a);
		a.click();
		a.remove();
	}

	function share() {
		if (!current || busy) return;
		const file = current.file;
		if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
			// Called synchronously inside the tap (iOS drops the user gesture after an await).
			navigator.share({ files: [file], title: m.badge_aria({ genre: badge.genre }) }).catch(() => {});
		} else {
			download();
		}
	}

	const pill = (on: boolean) =>
		`min-h-11 rounded-[2px] border border-ink text-[14px] font-semibold cursor-pointer ${on ? 'bg-ink text-bg' : 'bg-transparent text-ink'}`;
</script>

<div class="flex flex-col gap-[18px]">
	<fieldset class="m-0 border-0 border-t border-line p-0 pt-[18px]">
		<legend class="p-0 font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{m.share_format()}</legend>
		<div class="mt-2.5 grid grid-cols-2 gap-2">
			<button type="button" class={pill(format === 'square')} aria-pressed={format === 'square'} onclick={() => (format = 'square')}>
				{m.share_square()}
			</button>
			<button type="button" class={pill(format === 'stories')} aria-pressed={format === 'stories'} onclick={() => (format = 'stories')}>
				{m.share_stories()}
			</button>
		</div>
	</fieldset>

	<div class="flex justify-center">
		{#if current}
			<img
				src={current.url}
				alt={m.share_preview_alt()}
				class="block h-auto max-h-[340px] w-auto max-w-full border border-line"
			/>
		{/if}
	</div>

	<label class="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-t border-line pt-3 text-[15px]">
		<span class="min-w-0 [overflow-wrap:anywhere]">{m.share_show_user({ username })}</span>
		<input type="checkbox" bind:checked={showUser} class="h-[22px] w-[22px] shrink-0 accent-accent" />
	</label>

	<div class="flex flex-col gap-2.5" aria-busy={busy}>
		<button
			type="button"
			disabled={!ready}
			onclick={share}
			class="min-h-[52px] cursor-pointer rounded-[2px] border-0 bg-accent text-[16px] font-semibold text-bg disabled:cursor-default disabled:opacity-60"
		>
			{m.share_button()}
		</button>
		<button
			type="button"
			disabled={!ready}
			onclick={download}
			class="min-h-11 cursor-pointer rounded-[2px] border border-ink bg-transparent text-[14px] font-semibold text-ink disabled:cursor-default disabled:opacity-60"
		>
			{m.share_download()}
		</button>
		{#if failed}<p role="alert" class="m-0 text-center text-[12px] text-ink">{m.share_failed()}</p>{/if}
		<p class="m-0 text-center text-[12px] leading-normal text-muted">{m.share_note()}</p>
	</div>
</div>
