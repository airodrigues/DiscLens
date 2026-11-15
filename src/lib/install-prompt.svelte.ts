export interface InstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Shared across screens so a prompt captured on one page survives client-side navigation. */
export const installState = $state<{ event: InstallPromptEvent | null; installed: boolean }>({
	event: null,
	installed: false
});

let started = false;

/** Registers the browser install listeners once; safe to call repeatedly. */
export function startInstallCapture(): void {
	if (started || typeof window === 'undefined') return;
	started = true;
	window.addEventListener('beforeinstallprompt', (e: Event) => {
		e.preventDefault();
		installState.event = e as InstallPromptEvent;
	});
	window.addEventListener('appinstalled', () => {
		installState.event = null;
		installState.installed = true;
	});
}
