<script lang="ts">
	// Full-screen camera overlay that reads EAN/UPC barcodes. The detector library (ZXing compiled to WASM)
	// is loaded on demand so it stays out of the initial bundle. Without a camera, or without permission,
	// the same overlay offers a numeric field to type the code instead.
	import { onMount } from 'svelte';
	import { X } from 'lucide-svelte';
	import { isBarcode } from '#lib/barcode.js';
	import { m } from '#lib/paraglide/messages.js';

	let { onDetect, onClose }: { onDetect: (code: string) => void; onClose: () => void } = $props();

	const SCAN_INTERVAL_MS = 200; // ~5 frames per second

	let mode = $state<'starting' | 'scanning' | 'fallback'>('starting');
	let manual = $state('');
	let invalid = $state(false);
	let video = $state<HTMLVideoElement>();
	let dialog = $state<HTMLDivElement>();
	let closeButton = $state<HTMLButtonElement>();
	let manualInput = $state<HTMLInputElement>();

	let stream: MediaStream | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let disposed = false;

	function stopCamera() {
		if (timer) clearInterval(timer);
		timer = undefined;
		stream?.getTracks().forEach((t) => t.stop());
		stream = undefined;
		if (video) video.srcObject = null;
	}

	/** A code read by the camera or typed by hand: accepted when it is 8-14 digits. */
	function handleCode(raw: string): boolean {
		// An in-flight detect() must not call back once the overlay is closed.
		if (disposed) return false;
		const code = raw.trim();
		if (!isBarcode(code)) return false;
		stopCamera();
		onDetect(code);
		return true;
	}

	async function useFallback() {
		stopCamera();
		mode = 'fallback';
		await Promise.resolve();
		manualInput?.focus();
	}

	async function start() {
		try {
			if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera API');
			const media = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' },
				audio: false
			});
			if (disposed) {
				media.getTracks().forEach((t) => t.stop());
				return;
			}
			stream = media;
			const [{ BarcodeDetector, setZXingModuleOverrides }, wasm] = await Promise.all([
				import('barcode-detector/ponyfill'),
				import('zxing-wasm/reader/zxing_reader.wasm?url')
			]);
			// Serve the WASM from this app instead of the library's default CDN.
			setZXingModuleOverrides({
				locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm.default : prefix + path)
			});
			if (disposed) return stopCamera();
			const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'] });
			mode = 'scanning';
			await Promise.resolve();
			if (!video || !stream) return;
			video.srcObject = stream;
			await video.play().catch(() => {});
			// Disposed while play() was pending: onMount's cleanup already ran, so no timer may be created now.
			if (disposed) return stopCamera();
			if (timer) clearInterval(timer);
			let busy = false;
			timer = setInterval(async () => {
				if (busy || !video || video.readyState < 2) return;
				busy = true;
				try {
					for (const found of await detector.detect(video)) if (handleCode(found.rawValue)) return;
				} catch {
					// A frame that cannot be decoded is just skipped.
				} finally {
					busy = false;
				}
			}, SCAN_INTERVAL_MS);
		} catch {
			if (!disposed) await useFallback();
		}
	}

	function submitManual(event: SubmitEvent) {
		event.preventDefault();
		invalid = !handleCode(manual);
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			onClose();
			return;
		}
		if (event.key !== 'Tab' || !dialog) return;
		const items = [...dialog.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]:not([tabindex="-1"])')].filter(
			(el) => !el.hasAttribute('disabled')
		);
		if (items.length === 0) return;
		const first = items[0];
		const last = items[items.length - 1];
		const active = document.activeElement;
		if (event.shiftKey && (active === first || !dialog.contains(active))) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
			event.preventDefault();
			first.focus();
		}
	}

	onMount(() => {
		const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const overflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		closeButton?.focus();
		void start();
		return () => {
			disposed = true;
			stopCamera();
			document.body.style.overflow = overflow;
			opener?.focus();
		};
	});
</script>

<svelte:window onkeydown={onKeydown} />

<div
	bind:this={dialog}
	role="dialog"
	aria-modal="true"
	aria-labelledby="scanner-title"
	data-testid="scanner"
	class="fixed inset-0 z-50 flex flex-col bg-bg text-ink"
>
	<div class="flex items-center justify-between gap-3 px-5 pt-4">
		<h2 id="scanner-title" class="m-0 text-[20px] font-extrabold tracking-[-0.02em]">{m.scan_title()}</h2>
		<button
			bind:this={closeButton}
			type="button"
			onclick={onClose}
			aria-label={m.scan_close()}
			class="flex h-11 w-11 cursor-pointer items-center justify-center bg-transparent text-ink"
		>
			<X size={24} aria-hidden="true" />
		</button>
	</div>

	<div class="flex min-h-0 flex-1 flex-col gap-4 px-5 pt-4 pb-6">
		{#if mode === 'fallback'}
			<p data-testid="scanner-unavailable" class="m-0 text-[15px] text-muted">{m.scan_unavailable()}</p>
			<form onsubmit={submitManual} class="flex flex-col gap-3" novalidate>
				<label class="flex flex-col gap-2 font-mono text-[12px] tracking-[0.08em] text-muted uppercase">
					{m.scan_manual_label()}
					<input
						bind:this={manualInput}
						bind:value={manual}
						oninput={() => (invalid = false)}
						type="text"
						inputmode="numeric"
						autocomplete="off"
						enterkeyhint="search"
						aria-invalid={invalid}
						aria-describedby={invalid ? 'scanner-invalid' : undefined}
						data-testid="scanner-manual"
						class="box-border h-[52px] rounded-[2px] border border-ink bg-transparent px-3.5 font-sans text-[16px] font-medium tracking-normal text-ink normal-case outline-none focus-visible:border-accent"
					/>
				</label>
				{#if invalid}
					<p id="scanner-invalid" role="alert" class="m-0 text-[14px] text-accent">{m.scan_invalid()}</p>
				{/if}
				<button
					type="submit"
					class="min-h-12 cursor-pointer rounded-[2px] border-0 bg-accent px-[22px] font-sans text-[15px] font-semibold text-bg"
				>
					{m.scan_manual_submit()}
				</button>
			</form>
		{:else}
			<div class="relative min-h-0 flex-1 overflow-hidden bg-line">
				<!-- svelte-ignore a11y_media_has_caption -->
				<video bind:this={video} playsinline muted class="h-full w-full object-cover"></video>
				<div
					aria-hidden="true"
					class="pointer-events-none absolute top-1/2 left-1/2 h-[40%] w-[80%] -translate-x-1/2 -translate-y-1/2 border-2 border-accent"
				></div>
			</div>
			<p class="m-0 text-[15px] text-muted">{m.scan_hint()}</p>
		{/if}
	</div>
</div>
