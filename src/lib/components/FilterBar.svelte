<script lang="ts">
	import { Search } from 'lucide-svelte';
	import { href } from '#lib/i18n.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { Folder } from '#lib/types.js';

	interface Option {
		value: string;
		label: string;
	}

	let {
		values,
		folders,
		formats,
		decades,
		genres,
		active
	}: {
		values: { q: string; folder: string; format: string; decade: string; genre: string };
		folders: Folder[];
		formats: Option[];
		decades: Option[];
		genres: Option[];
		active: boolean;
	} = $props();

	const field =
		'h-11 min-w-0 w-full rounded-[2px] border border-line bg-bg px-3 font-sans text-[15px] text-ink focus:border-ink';
</script>

<!-- A plain GET form: works without JavaScript. Submitting drops `page`, so results restart at page 1. -->
<form method="GET" role="search" aria-label={m.filter_label()} class="flex flex-col gap-3">
	<label
		class="flex h-[52px] items-center gap-2.5 rounded-[2px] border border-ink px-3.5 focus-within:border-accent"
	>
		<Search size={20} aria-hidden="true" />
		<input
			type="search"
			name="q"
			value={values.q}
			maxlength="100"
			aria-label={m.filter_search()}
			placeholder={m.filter_search()}
			class="min-w-0 flex-1 border-0 bg-transparent font-sans text-[16px] font-medium text-ink outline-0 placeholder:text-muted"
		/>
	</label>
	<div class="grid grid-cols-2 gap-2 min-[820px]:grid-cols-4">
		<label class="flex min-w-0 flex-col gap-1">
			<span class="font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{m.filter_folder()}</span>
			<select name="folder" class={field}>
				<option value="">{m.filter_all()}</option>
				{#each folders as f (f.id)}
					<option value={String(f.id)} selected={values.folder === String(f.id)}>{f.name} ({f.count})</option>
				{/each}
			</select>
		</label>
		<label class="flex min-w-0 flex-col gap-1">
			<span class="font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{m.filter_format()}</span>
			<select name="format" class={field}>
				<option value="">{m.filter_all()}</option>
				{#each formats as o (o.value)}
					<option value={o.value} selected={values.format === o.value}>{o.label}</option>
				{/each}
			</select>
		</label>
		<label class="flex min-w-0 flex-col gap-1">
			<span class="font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{m.filter_decade()}</span>
			<select name="decade" class={field}>
				<option value="">{m.filter_all()}</option>
				{#each decades as o (o.value)}
					<option value={o.value} selected={values.decade === o.value}>{o.label}</option>
				{/each}
			</select>
		</label>
		<label class="flex min-w-0 flex-col gap-1">
			<span class="font-mono text-[12px] tracking-[0.08em] text-muted uppercase">{m.filter_genre()}</span>
			<select name="genre" class={field}>
				<option value="">{m.filter_all()}</option>
				{#each genres as o (o.value)}
					<option value={o.value} selected={values.genre === o.value}>{o.label}</option>
				{/each}
			</select>
		</label>
	</div>
	<div class="flex flex-wrap items-center gap-x-5 gap-y-2">
		<button
			type="submit"
			class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-[2px] border-0 bg-accent px-[22px] font-sans text-[15px] font-semibold text-bg hover:brightness-110"
		>
			{m.filter_apply()}
		</button>
		{#if active}
			<a href={href('/collection')} class="inline-flex min-h-11 items-center text-[14px] underline">
				{m.filter_clear()}
			</a>
		{/if}
	</div>
</form>
