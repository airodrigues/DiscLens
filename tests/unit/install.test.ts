import { describe, expect, it } from 'vitest';
import { installMode } from '../../src/lib/install';

const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPAD =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const ANDROID_CHROME =
	'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const ANDROID_FF = 'Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0';
const WIN_CHROME =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const base = { standalone: false, hasPrompt: false, maxTouchPoints: 0 };

describe('installMode', () => {
	it('standalone wins over everything', () => {
		expect(installMode({ ...base, userAgent: IPHONE, standalone: true, hasPrompt: true })).toBe('installed');
	});
	it('a captured prompt gives prompt', () => {
		expect(installMode({ ...base, userAgent: ANDROID_CHROME, hasPrompt: true })).toBe('prompt');
	});
	it('iPhone Safari is ios', () => {
		expect(installMode({ ...base, userAgent: IPHONE, maxTouchPoints: 5 })).toBe('ios');
	});
	it('iPadOS reporting Macintosh is ios only with touch', () => {
		expect(installMode({ ...base, userAgent: IPAD, maxTouchPoints: 5 })).toBe('ios');
		expect(installMode({ ...base, userAgent: IPAD, maxTouchPoints: 0 })).toBe('desktop');
	});
	it('Android without prompt is android-manual', () => {
		expect(installMode({ ...base, userAgent: ANDROID_FF })).toBe('android-manual');
	});
	it('Windows Chrome without prompt is desktop', () => {
		expect(installMode({ ...base, userAgent: WIN_CHROME })).toBe('desktop');
	});
});
