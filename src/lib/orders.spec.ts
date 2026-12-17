import { describe, expect, it } from 'vitest';
import { addressLines, formatPostcode, shippingInput } from './orders.ts';

// Delivery addresses for prints (step 33).

describe('shipping addresses', () => {
	const good = { name: ' Bea ', line1: '1 High St', city: 'Leeds', postcode: 'ls11aa' };

	it('tidies a UK postcode', () => {
		expect(formatPostcode('sw1a1aa')).toBe('SW1A 1AA');
		expect(formatPostcode(' M1  1AE ')).toBe('M1 1AE');
		expect(shippingInput.parse(good)).toEqual({
			name: 'Bea',
			line1: '1 High St',
			line2: null,
			city: 'Leeds',
			county: null,
			postcode: 'LS1 1AA'
		});
	});

	it('refuses missing lines and postcodes from elsewhere', () => {
		for (const postcode of ['90210', 'SW1A', '1AA SW1', 'SW1A 1AAA', ''])
			expect(shippingInput.safeParse({ ...good, postcode }).success).toBe(false);
		for (const key of ['name', 'line1', 'city'] as const)
			expect(shippingInput.safeParse({ ...good, [key]: '  ' }).success).toBe(false);
		expect(shippingInput.safeParse({ ...good, extra: 'x' }).success).toBe(false);
	});

	it('shows an address as lines, the country only when not the UK', () => {
		const s = {
			name: 'Bea',
			line1: '1 High St',
			line2: null,
			city: 'Leeds',
			county: 'West Yorkshire',
			postcode: 'LS1 1AA',
			country: 'GB'
		};
		expect(addressLines(s)).toEqual(['Bea', '1 High St', 'Leeds', 'West Yorkshire', 'LS1 1AA']);
		expect(addressLines({ ...s, country: 'IE' }).at(-1)).toBe('IE');
	});
});

describe('tracking (step 34)', () => {
	it('takes a number or an https link; nothing is null', async () => {
		const { trackingInput, trackingHref } = await import('./orders.ts');
		expect(trackingInput.parse('  AB123456789GB ')).toBe('AB123456789GB');
		expect(trackingInput.parse('')).toBeNull();
		expect(trackingInput.parse('Royal Mail: AB1')).toBe('Royal Mail: AB1');
		expect(trackingInput.safeParse('http://track.example/1').success).toBe(false);
		expect(trackingInput.safeParse('javascript://x').success).toBe(false);
		expect(trackingInput.safeParse('x'.repeat(201)).success).toBe(false);
		expect(trackingHref('https://track.example/AB1?x=1')).toBe('https://track.example/AB1?x=1');
		expect(trackingHref('AB123')).toBeNull();
		expect(trackingHref('javascript:alert(1)')).toBeNull();
		expect(trackingHref(null)).toBeNull();
	});
});
