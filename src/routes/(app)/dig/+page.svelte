<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ExternalLink, ScanBarcode, Search } from 'lucide-svelte';
	import { isBarcode } from '#lib/barcode.js';
	import { formatPrice, mainPriceFontSize } from '#lib/format.js';
	import { href } from '#lib/i18n.js';
	import { loadLibrary, searchLocal } from '#lib/offline/library.js';
	import { m } from '#lib/paraglide/messages.js';
	import type { ReleaseDetail, ReleaseWithStatus } from '#lib/types.js';
	import BarcodeScanner from '#lib/components/BarcodeScanner.svelte';
	import Button from '#lib/components/Button.svelte';
	import DiscogsAttribution from '#lib/components/DiscogsAttribution.svelte';
	import { releaseUrl } from '#lib/discogs-links.js';
	import CoverThumb from '#lib/components/CoverThumb.svelte';
	import InstallHint from '#lib/components/InstallHint.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import ReleaseRow from '#lib/components/ReleaseRow.svelte';
	import StatusBanner from '#lib/components/StatusBanner.svelte';

	const DEBOUNCE_MS = 350;
	const MONO_LABEL = 'font-mono text-[12px] font-normal tracking-[0.08em] text-muted uppercase';

	const ROW_BUTTON =
		'block w-full cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent';

	const PRICE_SIZE = { 32: 'text-[32px]', 26: 'text-[26px]', 22: 'text-[22px]' } as const;

	type Phase = 'idle' | 'loading' | 'ready' | 'none' | 'error' | 'offline';
	// What the offline screen shows: matches from the local copy, no copy yet, no match, or a barcode (needs the network).
	type OfflineKind = 'results' | 'empty' | 'none' | 'barcode';

	let query = $state('');
	let phase = $state<Phase>('idle');
	let errorCode = $state('');
	let offlineKind = $state<OfflineKind>('none');
	let results = $state<ReleaseWithStatus[]>([]);
	let selectedId = $state<number | null>(null);
	let detail = $state<ReleaseDetail | null>(null);
	let detailLoading = $state(false);
	let detailFailed = $state(false);
	let scanning = $state(false);
	let cameraButton = $state<HTMLButtonElement>();
	let input = $state<HTMLInputElement>();

	let timer: ReturnType<typeof setTimeout> | undefined;
	let searchAbort: AbortController | undefined;
	let detailAbort: AbortController | undefined;
	// Bumped on every request so a slow, stale response never overwrites a newer one.
	let searchSeq = 0;
	let detailSeq = 0;
	let lastSearch = '';

	const offline = $derived(phase === 'offline');
	const others = $derived(results.filter((r) => r.id !== selectedId));
	const localMain = $derived(offline ? (results.find((r) => r.id === selectedId) ?? null) : null);
	const errorText = $derived(
		errorCode === 'rate_limited'
			? m.dig_error_rate_limited()
			: errorCode === 'discogs_unavailable'
				? m.dig_error_unavailable()
				: m.dig_error_generic()
	);

	// Text typed before hydration finished (the field is usable as soon as the HTML arrives) has no handler yet.
	onMount(() => {
		if (input && input.value.trim().length >= 2) {
			query = input.value;
			onInput();
		}
	});

	onDestroy(() => {
		clearTimeout(timer);
		searchAbort?.abort();
		detailAbort?.abort();
	});

	/** Reads the JSON body of a failed answer; an expired Discogs token sends the user back to the landing page. */
	async function failure(res: Response): Promise<string> {
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		if (res.status === 401) {
			window.location.assign(`${href('/')}?auth=expired`);
			return 'unauthorized';
		}
		return body.error ?? 'unknown';
	}

	async function loadDetail(id: number) {
		detailAbort?.abort();
		const abort = (detailAbort = new AbortController());
		const seq = ++detailSeq;
		selectedId = id;
		detail = null;
		detailFailed = false;
		detailLoading = true;
		try {
			const res = await fetch(resolve('/api/release/[id]', { id: String(id) }), { signal: abort.signal });
			if (seq !== detailSeq) return;
			if (!res.ok) {
				const code = await failure(res);
				if (seq !== detailSeq) return;
				if (code === 'no_token') {
					errorCode = code;
					phase = 'error';
				} else detailFailed = true;
				return;
			}
			const body = (await res.json()) as ReleaseDetail;
			if (seq === detailSeq) detail = body;
		} catch {
			if (seq === detailSeq && !abort.signal.aborted) detailFailed = true;
		} finally {
			if (seq === detailSeq) detailLoading = false;
		}
	}

	async function runSearch(text: string) {
		clearTimeout(timer);
		const term = text.trim();
		lastSearch = term;
		const params = new URLSearchParams(isBarcode(term) ? { barcode: term } : { q: term });
		searchAbort?.abort();
		detailAbort?.abort();
		detailSeq++;
		const abort = (searchAbort = new AbortController());
		const seq = ++searchSeq;
		phase = 'loading';
		detail = null;
		detailLoading = false;
		detailFailed = false;
		try {
			const res = await fetch(`${resolve('/api/search')}?${params}`, { signal: abort.signal });
			if (seq !== searchSeq) return;
			if (!res.ok) {
				const code = await failure(res);
				if (seq !== searchSeq) return;
				errorCode = code;
				phase = 'error';
				return;
			}
			const body = (await res.json()) as ReleaseWithStatus[];
			if (seq !== searchSeq) return;
			results = body;
			selectedId = null;
			if (body.length === 0) {
				phase = 'none';
				return;
			}
			phase = 'ready';
			void loadDetail(body[0].id);
		} catch {
			if (seq !== searchSeq || abort.signal.aborted) return;
			// The request itself failed (no HTTP answer at all): that is "offline". Server errors never get here.
			await showOffline(term, seq);
		}
	}

	/** Answers from the local copy of the library when the server cannot be reached. */
	async function showOffline(term: string, seq: number) {
		errorCode = '';
		if (isBarcode(term)) {
			results = [];
			selectedId = null;
			offlineKind = 'barcode';
			phase = 'offline';
			return;
		}
		const entries = await loadLibrary(page.data.user?.id ?? -1);
		if (seq !== searchSeq) return;
		const matches = searchLocal(entries, term);
		results = matches.map((e) => ({
			id: e.releaseId,
			masterId: e.masterId,
			title: e.title,
			artist: e.artist,
			year: e.year,
			country: null,
			format: 'Other' as const,
			formatText: '',
			genres: [],
			styles: [],
			label: null,
			thumb: e.thumb,
			status: e.status
		}));
		selectedId = results[0]?.id ?? null;
		offlineKind = entries.length === 0 ? 'empty' : matches.length === 0 ? 'none' : 'results';
		phase = 'offline';
	}

	function reset() {
		clearTimeout(timer);
		searchAbort?.abort();
		detailAbort?.abort();
		searchSeq++;
		detailSeq++;
		phase = 'idle';
		results = [];
		selectedId = null;
		detail = null;
		detailLoading = false;
		detailFailed = false;
		lastSearch = '';
	}

	function onInput() {
		clearTimeout(timer);
		const term = query.trim();
		if (term.length < 2) return reset();
		timer = setTimeout(() => void runSearch(term), DEBOUNCE_MS);
	}

	function onSubmit(event: SubmitEvent) {
		event.preventDefault();
		const term = query.trim();
		if (term.length < 2) return reset();
		void runSearch(term);
	}

	function retry() {
		if (errorCode === 'no_token') return;
		void runSearch(lastSearch || query);
	}

	function select(id: number) {
		window.scrollTo({ top: 0 });
		if (offline) selectedId = id;
		else void loadDetail(id);
	}

	function onScanned(code: string) {
		scanning = false;
		query = code;
		void runSearch(code);
		void tick().then(() => cameraButton?.focus());
	}

	async function closeScanner() {
		scanning = false;
		await tick();
		cameraButton?.focus();
	}

	const mainPrice = $derived(detail && detail.lowestPrice !== null ? formatPrice(detail.lowestPrice, detail.currency) : '—');
	const metaLine = (r: ReleaseDetail['release']) =>
		[r.year, r.formatText, r.country].filter((p) => p !== null && p !== '').join(' · ');
</script>

<svelte:head><title>{m.page_dig()} · DiscLens</title></svelte:head>

<div class="flex w-full max-w-[560px] flex-col gap-4">
	<header class="flex flex-col gap-3.5">
		<h1 class="m-0 text-[32px] font-extrabold tracking-[-0.03em] lg:text-[56px] lg:leading-none">{m.page_dig()}</h1>
		<InstallHint variant="strip" />
		<form role="search" onsubmit={onSubmit} class="flex gap-2">
			<label
				class="box-border flex h-[52px] min-w-0 flex-1 items-center gap-2.5 rounded-[2px] border border-ink px-3.5 focus-within:border-accent"
			>
				<Search size={20} strokeWidth={2} aria-hidden="true" class="shrink-0" />
				<span class="sr-only">{m.dig_search_label()}</span>
				<input
					type="search"
					bind:this={input}
					bind:value={query}
					oninput={onInput}
					placeholder={m.dig_search_placeholder()}
					inputmode="search"
					enterkeyhint="search"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					maxlength="100"
					data-testid="dig-input"
					class="min-w-0 flex-1 border-0 bg-transparent font-sans text-[16px] font-medium text-ink placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
				/>
			</label>
			<button
				bind:this={cameraButton}
				type="button"
				onclick={() => (scanning = true)}
				aria-label={m.dig_camera()}
				data-testid="dig-camera"
				class="flex h-[52px] w-[52px] shrink-0 cursor-pointer items-center justify-center rounded-[2px] border-0 bg-accent text-bg"
			>
				<ScanBarcode size={24} strokeWidth={2} aria-hidden="true" />
			</button>
		</form>
	</header>

	<p class="sr-only" role="status">
		{#if phase === 'loading'}{m.dig_loading()}{/if}
	</p>

	{#if phase === 'idle'}
		<p data-testid="dig-hint" class="m-0 max-w-prose text-[15px] text-muted">{m.dig_hint()}</p>
	{:else if phase === 'loading'}
		<div data-testid="dig-loading" aria-hidden="true" class="flex animate-pulse flex-col gap-4 motion-reduce:animate-none">
			<div class="h-[46px] bg-line"></div>
			<div class="flex gap-4">
				<div class="h-[112px] w-[112px] shrink-0 bg-line"></div>
				<div class="flex flex-1 flex-col gap-2.5 pt-1">
					<div class="h-5 w-4/5 bg-line"></div>
					<div class="h-4 w-3/5 bg-line"></div>
					<div class="h-3 w-2/5 bg-line"></div>
				</div>
			</div>
			<div class="h-[88px] border-t border-line bg-line/40"></div>
		</div>
	{:else if phase === 'none'}
		<div data-testid="dig-none">
			<EmptyState title={m.dig_none_title()} body={m.dig_none_body()} />
		</div>
	{:else if phase === 'error'}
		{#if errorCode === 'no_token'}
			<div data-testid="dig-no-token">
				<EmptyState
					title={m.dig_none_title()}
					body={m.dig_no_token()}
					actionHref={href('/auth/login')}
					actionLabel={m.dig_no_token_action()}
				/>
			</div>
		{:else}
			<div data-testid="dig-error" role="alert" class="flex flex-col items-start gap-3 border-t border-line pt-4">
				<p class="m-0 text-[15px]">{errorText}</p>
				<Button variant="outline" onclick={retry}>{m.dig_retry()}</Button>
			</div>
		{/if}
	{:else if phase === 'offline'}
		<div
			data-testid="offline-notice"
			role="status"
			class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-y border-line py-3"
		>
			<p class="m-0 min-w-0 flex-1 basis-56 text-[14px]">{m.dig_offline_notice()}</p>
			<Button variant="outline" onclick={retry}>{m.dig_retry()}</Button>
		</div>
		{#if offlineKind === 'barcode'}
			<p data-testid="offline-barcode" class="m-0 max-w-prose text-[15px]">{m.dig_offline_barcode()}</p>
		{:else if offlineKind === 'empty'}
			<div data-testid="offline-empty">
				<EmptyState title={m.dig_offline_empty_title()} body={m.dig_offline_empty_body()} />
			</div>
		{:else if offlineKind === 'none'}
			<div data-testid="offline-none">
				<EmptyState title={m.dig_offline_none_title()} body={m.dig_offline_none_body()} />
			</div>
		{:else if localMain}
			<section data-testid="main-result" aria-label={m.dig_main_result()} class="flex flex-col gap-4">
				<div data-testid="main-banner"><StatusBanner status={localMain.status} /></div>
				<div class="flex gap-4">
					<CoverThumb src={localMain.thumb} size={112} seed={localMain.id} />
					<div class="flex min-w-0 flex-col gap-1">
						<div class="text-[20px] leading-[1.15] font-extrabold tracking-[-0.01em] [overflow-wrap:anywhere]">
							{localMain.title}
						</div>
						{#if localMain.artist}
							<div class="text-[15px] [overflow-wrap:anywhere]">{localMain.artist}</div>
						{/if}
						{#if localMain.year}
							<div class="mt-1 font-mono text-[12px] text-muted">{localMain.year}</div>
						{/if}
					</div>
				</div>
				<p data-testid="offline-price" class="m-0 border-y border-line py-3.5 text-[15px] text-muted">
					{m.dig_offline_price()}
				</p>
				<DiscogsAttribution href={releaseUrl(localMain.id)} class="-mt-2 self-start" />
			</section>
			{#if others.length > 0}
				<section aria-label={m.dig_results_label()}>
					<h2 class="m-0 mb-1 {MONO_LABEL}">{m.dig_more_results()}</h2>
					<ul data-testid="result-list" class="m-0 flex list-none flex-col border-t border-line p-0">
						{#each others as r (r.id)}
							<li data-testid="result-item" class="flex items-stretch">
								<button type="button" onclick={() => select(r.id)} class="{ROW_BUTTON} min-w-0 flex-1">
									<ReleaseRow release={r} badge={r.status} discogsLink={false} />
								</button>
								<a
									href={releaseUrl(r.id)}
									target="_blank"
									rel="noopener"
									aria-label={m.view_on_discogs()}
									title={m.view_on_discogs()}
									class="inline-flex min-h-11 w-11 shrink-0 items-center justify-center border-b border-line text-muted hover:text-ink"
								>
									<ExternalLink size={18} aria-hidden="true" />
								</a>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
		{/if}
	{:else}
		<section data-testid="main-result" aria-label={m.dig_main_result()} class="flex flex-col gap-4">
			{#if detail}
				{#if detail.status !== 'none'}
					<div data-testid="main-banner"><StatusBanner status={detail.status} /></div>
				{/if}
				<div class="flex gap-4">
					<CoverThumb src={detail.release.thumb} size={112} seed={detail.release.id} />
					<div class="flex min-w-0 flex-col gap-1">
						<div class="text-[20px] leading-[1.15] font-extrabold tracking-[-0.01em] [overflow-wrap:anywhere]">
							{detail.release.title}
						</div>
						{#if detail.release.artist}
							<div class="text-[15px] [overflow-wrap:anywhere]">{detail.release.artist}</div>
						{/if}
						<div class="mt-1 font-mono text-[12px] leading-normal text-muted [overflow-wrap:anywhere]">
							{metaLine(detail.release)}
							{#if detail.release.label}<br />{detail.release.label}{/if}
						</div>
					</div>
				</div>
				<div class="grid grid-cols-2 gap-4 border-t border-ink border-b-line py-3.5 border-b">
					<div class="min-w-0">
						<div class={MONO_LABEL}>{m.dig_lowest_price()}</div>
						<div
							data-testid="main-price"
							class="mt-1 font-extrabold tracking-[-0.02em] whitespace-nowrap tabular-nums {PRICE_SIZE[mainPriceFontSize(mainPrice)]}"
						>
							{mainPrice}
						</div>
					</div>
					<div class="min-w-0">
						<div class={MONO_LABEL}>{m.dig_for_sale()}</div>
						<div data-testid="main-for-sale" class="mt-1 text-[32px] font-extrabold tracking-[-0.02em]">
							{detail.numForSale}
						</div>
					</div>
				</div>
				<DiscogsAttribution href={releaseUrl(detail.release.id)} class="-mt-2 self-start" />
				{#if detail.otherVersions.length > 0}
					<section>
						<h2 class="m-0 mb-1 {MONO_LABEL}">{m.dig_other_editions()}</h2>
						<ul data-testid="other-versions" class="m-0 flex list-none flex-col p-0">
							{#each detail.otherVersions as v (v.id)}
								<li class="flex items-stretch">
									<button type="button" onclick={() => select(v.id)} class="{ROW_BUTTON} min-w-0 flex-1">
										<ReleaseRow
											release={v}
											badge={v.status === 'have' || v.status === 'want' ? v.status : undefined}
											discogsLink={false}
										/>
									</button>
									<a
										href={releaseUrl(v.id)}
										target="_blank"
										rel="noopener"
										aria-label={m.view_on_discogs()}
										title={m.view_on_discogs()}
										class="inline-flex min-h-11 w-11 shrink-0 items-center justify-center border-b border-line text-muted hover:text-ink"
									>
										<ExternalLink size={18} aria-hidden="true" />
									</a>
								</li>
							{/each}
						</ul>
					</section>
				{/if}
			{:else if detailFailed}
				<div data-testid="dig-release-error" role="alert" class="flex flex-col items-start gap-3 border-t border-line pt-4">
					<p class="m-0 text-[15px]">{m.dig_release_error()}</p>
					<Button variant="outline" onclick={() => selectedId !== null && loadDetail(selectedId)}>
						{m.dig_retry()}
					</Button>
				</div>
			{:else}
				<div data-testid="main-loading" aria-hidden="true" class="flex animate-pulse flex-col gap-4 motion-reduce:animate-none">
					<div class="h-[46px] bg-line"></div>
					<div class="flex gap-4">
						<div class="h-[112px] w-[112px] shrink-0 bg-line"></div>
						<div class="flex flex-1 flex-col gap-2.5 pt-1">
							<div class="h-5 w-4/5 bg-line"></div>
							<div class="h-4 w-3/5 bg-line"></div>
							<div class="h-3 w-2/5 bg-line"></div>
						</div>
					</div>
					<div class="h-[88px] border-t border-line bg-line/40"></div>
				</div>
			{/if}
		</section>

		{#if others.length > 0}
			<section aria-label={m.dig_results_label()}>
				<h2 class="m-0 mb-1 {MONO_LABEL}">{m.dig_more_results()}</h2>
				<ul data-testid="result-list" class="m-0 flex list-none flex-col border-t border-line p-0">
					{#each others as r (r.id)}
						<li data-testid="result-item">
							<button
								type="button"
								onclick={() => select(r.id)}
								class={ROW_BUTTON}
							>
								<ReleaseRow release={r} badge={r.status} />
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</div>

{#if scanning}
	<BarcodeScanner onDetect={onScanned} onClose={closeScanner} />
{/if}
