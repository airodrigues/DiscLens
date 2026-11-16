<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { ScanBarcode, Search } from 'lucide-svelte';
	import { isBarcode } from '#lib/barcode.js';
	import { FRESH_MS, isFresh } from '#lib/freshness.js';
	import { formatPrice, mainPriceFontSize } from '#lib/format.js';
	import { GarimpoError, releaseDetail, searchDiscogs } from '#lib/garimpo-client.js';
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
	import ReconnectNotice from '#lib/components/ReconnectNotice.svelte';
	import SecondaryRow from '#lib/components/SecondaryRow.svelte';
	import StatusBanner from '#lib/components/StatusBanner.svelte';

	const DEBOUNCE_MS = 350;
	const MONO_LABEL = 'font-mono text-[12px] font-normal tracking-[0.08em] text-muted uppercase';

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
	// When the price on screen was fetched (ms) and the clock the staleness is judged by; see the $effect below.
	let detailAt = $state<number | null>(null);
	let clock = $state(Date.now());
	let detailLoading = $state(false);
	let detailFailed = $state(false);
	let detailCode = $state('');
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
	// Discogs data may not stay on screen once it is more than six hours old: a detail left open that long swaps its
	// price and copies for "updating…" and is fetched again in the background.
	const detailStale = $derived(
		(detail !== null && detail.priceUpdating === true) || (detail !== null && detailAt !== null && !isFresh(new Date(detailAt).toISOString(), clock))
	);
	const others = $derived(results.filter((r) => r.id !== selectedId));
	const localMain = $derived(offline ? (results.find((r) => r.id === selectedId) ?? null) : null);
	const errorText = $derived(
		errorCode === 'rate_limited'
			? m.dig_error_rate_limited()
			: errorCode === 'discogs_unavailable'
				? m.dig_error_unavailable()
				: errorCode === 'not_allowed'
					? m.dig_error_not_allowed()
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

	$effect(() => {
		if (detailAt === null) return;
		const tickClock = () => (clock = Date.now());
		// A timer can sleep with the tab, so the clock is also read again when the tab is shown.
		const timeout = setTimeout(tickClock, Math.max(0, detailAt + FRESH_MS - Date.now()));
		const onVisible = () => document.visibilityState === 'visible' && tickClock();
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearTimeout(timeout);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});
	// Runs once when the detail turns stale (everything else is read untracked, so a failed refresh does not loop).
	$effect(() => {
		if (!detailStale) return;
		untrack(() => {
			if (selectedId !== null && !detailLoading && navigator.onLine) void loadDetail(selectedId, true);
		});
	});

	/** The session is gone: back to the landing page. */
	function expired() {
		window.location.assign(`${href('/')}?auth=expired`);
	}
	/** Discogs refused the token (the server flagged the account and kept the session): the reconnect line appears in the shell. */
	function reconnect() {
		void invalidate('app:shell').catch(() => {});
	}

	/** `quiet` re-fetches the detail on screen without clearing it (it already shows "updating…"). */
	async function loadDetail(id: number, quiet = false) {
		detailAbort?.abort();
		const abort = (detailAbort = new AbortController());
		const seq = ++detailSeq;
		selectedId = id;
		if (!quiet) {
			detail = null;
			detailAt = null;
		}
		detailFailed = false;
		detailCode = '';
		detailLoading = true;
		try {
			const body = await releaseDetail(id, page.data.user?.currency ?? '', abort.signal);
			if (seq === detailSeq) {
				detail = body;
				detailAt = clock = Date.now();
			}
		} catch (err) {
			if (seq !== detailSeq || abort.signal.aborted) return;
			if (err instanceof GarimpoError && err.code === 'unauthorized') return expired();
			if (err instanceof GarimpoError && err.code === 'reconnect_needed') reconnect();
			if (quiet) return;
			if (err instanceof GarimpoError && err.code === 'no_token') {
				errorCode = err.code;
				phase = 'error';
			} else {
				detailCode = err instanceof GarimpoError ? err.code : '';
				detailFailed = true;
			}
		} finally {
			if (seq === detailSeq) detailLoading = false;
		}
	}

	async function runSearch(text: string) {
		clearTimeout(timer);
		const term = text.trim();
		lastSearch = term;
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
			const body = await searchDiscogs(term, abort.signal);
			if (seq !== searchSeq) return;
			results = body;
			selectedId = null;
			if (body.length === 0) {
				phase = 'none';
				return;
			}
			phase = 'ready';
			void loadDetail(body[0].id);
		} catch (err) {
			if (seq !== searchSeq || abort.signal.aborted) return;
			if (err instanceof GarimpoError && err.code !== 'offline') {
				if (err.code === 'unauthorized') return expired();
				if (err.code === 'reconnect_needed') reconnect();
				errorCode = err.code;
				phase = 'error';
				return;
			}
			// Our own server could not be reached (no HTTP answer at all): that is "offline". Server errors never get here.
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
		{:else if errorCode === 'reconnect_needed'}
			<ReconnectNotice testid="dig-reconnect" />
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
					{m.fresh_offline_price()}
				</p>
				<DiscogsAttribution href={releaseUrl(localMain.id)} class="-mt-2 self-start" />
			</section>
			{#if others.length > 0}
				<section aria-label={m.dig_results_label()}>
					<h2 class="m-0 mb-1 {MONO_LABEL}">{m.dig_more_results()}</h2>
					<ul data-testid="result-list" class="m-0 flex list-none flex-col border-t border-line p-0">
						{#each others as r (r.id)}
							<SecondaryRow testid="result-item" release={r} badge={r.status} onselect={() => select(r.id)} />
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
						{#if detailStale}
							<div data-testid="price-updating" class="mt-2 text-[14px] text-muted">{m.fresh_updating()}</div>
						{:else}
							<div
								data-testid="main-price"
								class="mt-1 font-extrabold tracking-[-0.02em] whitespace-nowrap tabular-nums {PRICE_SIZE[mainPriceFontSize(mainPrice)]}"
							>
								{mainPrice}
							</div>
						{/if}
					</div>
					<div class="min-w-0">
						<div class={MONO_LABEL}>{m.dig_for_sale()}</div>
						{#if detailStale}
							<div class="mt-2 text-[14px] text-muted" aria-hidden="true">—</div>
						{:else}
							<div data-testid="main-for-sale" class="mt-1 text-[32px] font-extrabold tracking-[-0.02em]">
								{detail.numForSale}
							</div>
						{/if}
					</div>
				</div>
				<DiscogsAttribution href={releaseUrl(detail.release.id)} class="-mt-2 self-start" />
				{#if detail.otherVersions.length > 0}
					<section>
						<h2 class="m-0 mb-1 {MONO_LABEL}">{m.dig_other_editions()}</h2>
						<ul data-testid="other-versions" class="m-0 flex list-none flex-col p-0">
							{#each detail.otherVersions as v (v.id)}
								<SecondaryRow
									release={v}
									badge={v.status === 'have' || v.status === 'want' ? v.status : undefined}
									onselect={() => select(v.id)}
								/>
							{/each}
						</ul>
					</section>
				{/if}
			{:else if detailFailed && detailCode === 'reconnect_needed'}
				<ReconnectNotice testid="dig-reconnect" />
			{:else if detailFailed}
				<div data-testid="dig-release-error" role="alert" class="flex flex-col items-start gap-3 border-t border-line pt-4">
					<p class="m-0 text-[15px]">
						{detailCode === 'rate_limited'
							? m.dig_error_rate_limited()
							: detailCode === 'not_allowed'
								? m.dig_error_not_allowed()
								: m.dig_release_error()}
					</p>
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
						<SecondaryRow testid="result-item" release={r} badge={r.status} onselect={() => select(r.id)} />
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</div>

{#if scanning}
	<BarcodeScanner onDetect={onScanned} onClose={closeScanner} />
{/if}
