import { describe, expect, it } from 'vitest';
import { isAppleTouchDevice } from './device.ts';

const SAFARI_IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const SAFARI_MAC =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const CHROME_ANDROID =
	'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

describe('iPhone and iPad', () => {
	it('recognises iPhones, and iPads that say they are Macs', () => {
		expect(
			isAppleTouchDevice({ userAgent: SAFARI_IPHONE, platform: 'iPhone', maxTouchPoints: 5 })
		).toBe(true);
		expect(
			isAppleTouchDevice({ userAgent: SAFARI_MAC, platform: 'MacIntel', maxTouchPoints: 5 })
		).toBe(true);
	});

	it('leaves out Macs and other phones', () => {
		expect(
			isAppleTouchDevice({ userAgent: SAFARI_MAC, platform: 'MacIntel', maxTouchPoints: 0 })
		).toBe(false);
		expect(
			isAppleTouchDevice({ userAgent: CHROME_ANDROID, platform: 'Linux armv8l', maxTouchPoints: 5 })
		).toBe(false);
	});
});
