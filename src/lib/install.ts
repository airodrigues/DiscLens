export type InstallMode = 'installed' | 'prompt' | 'ios' | 'android-manual' | 'desktop';

export function installMode(input: {
	userAgent: string;
	standalone: boolean;
	hasPrompt: boolean;
	maxTouchPoints: number;
}): InstallMode {
	if (input.standalone) return 'installed';
	if (input.hasPrompt) return 'prompt';
	const ua = input.userAgent;
	if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && input.maxTouchPoints > 1)) return 'ios';
	if (/Android/.test(ua)) return 'android-manual';
	return 'desktop';
}
