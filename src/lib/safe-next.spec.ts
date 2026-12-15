import { describe, expect, it } from 'vitest';
import { deviceName } from './device-name.ts';
import { safeNext } from './safe-next.ts';

describe('safeNext', () => {
	it.each([
		['/account/security', '/account/security'],
		['/dashboard?tab=2#x', '/dashboard?tab=2#x'],
		[null, '/dashboard'],
		['', '/dashboard'],
		['//evil.example/x', '/dashboard'],
		['/\\evil.example', '/dashboard'],
		['https://evil.example', '/dashboard'],
		['javascript:alert(1)', '/dashboard'],
		['/%2F%2Fevil.example', '/%2F%2Fevil.example'],
		// Dot segments are removed when parsed and must not leave "//host".
		['/.//evil.example', '/dashboard'],
		['/a/..//evil.example', '/dashboard'],
		['/%2e//evil.example', '/dashboard'],
		['/./\\evil.example', '/dashboard'],
		['/albums/../dashboard', '/dashboard']
	])('%s → %s', (input, expected) => {
		expect(safeNext(input)).toBe(expected);
	});
});

describe('deviceName', () => {
	it.each([
		[
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
			'Safari on iPhone'
		],
		[
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
			'Chrome on Mac'
		],
		[
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
			'Edge on Windows'
		],
		['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox on Linux'],
		['', 'Unknown device'],
		[null, 'Unknown device']
	])('%s', (ua, expected) => {
		expect(deviceName(ua)).toBe(expected);
	});
});
