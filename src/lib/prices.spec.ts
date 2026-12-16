import { describe, expect, it } from 'vitest';
import { formatPrice, poundsToPence, priceBasket, pricesProblem } from './prices.ts';

describe('prices', () => {
	it('reads pounds as whole pence', () => {
		expect(poundsToPence('7.5')).toBe(750);
		expect(poundsToPence('£ 7.50')).toBe(750);
		expect(poundsToPence('1,250')).toBe(125000);
		expect(poundsToPence('0.3')).toBe(30);
		expect(poundsToPence('')).toBeNull();
		expect(poundsToPence('7.555')).toBeUndefined();
		expect(poundsToPence('-1')).toBeUndefined();
		expect(poundsToPence('abc')).toBeUndefined();
	});

	it('shows prices', () => {
		expect(formatPrice(30)).toBe('30p');
		expect(formatPrice(750)).toBe('£7.50');
		expect(formatPrice(125000)).toBe('£1,250.00');
	});

	it('accepts 30p to £10,000, and a whole album dearer than one photo', () => {
		expect(pricesProblem({ photoPricePence: 30, albumPricePence: null })).toBeNull();
		expect(pricesProblem({ photoPricePence: 29, albumPricePence: null })?.field).toBe(
			'photoPricePence'
		);
		expect(pricesProblem({ photoPricePence: 300, albumPricePence: 1_000_001 })?.field).toBe(
			'albumPricePence'
		);
		expect(pricesProblem({ photoPricePence: 300, albumPricePence: 300 })?.message).toMatch(
			/more than one photo/
		);
		expect(pricesProblem({ photoPricePence: 300, albumPricePence: 301 })).toBeNull();
	});

	it('prices nothing when the album has no photo price', () => {
		expect(
			priceBasket({ photoPricePence: null, albumPricePence: null }, ['a'], {
				photoIds: ['a'],
				wholeAlbum: false
			})
		).toMatchObject({ lines: [], totalPence: 0, missing: ['a'] });
	});

	it('lists photos no longer in the album and leaves them out', () => {
		expect(
			priceBasket({ photoPricePence: 250, albumPricePence: null }, ['a', 'b'], {
				photoIds: ['b', 'x'],
				wholeAlbum: true
			})
		).toMatchObject({
			lines: [{ kind: 'photo', photoId: 'b', pence: 250 }],
			totalPence: 250,
			missing: ['x'],
			albumUnavailable: true
		});
	});
});
