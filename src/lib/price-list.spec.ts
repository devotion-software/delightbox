import { describe, expect, it } from 'vitest';
import {
	hasPricedSize,
	onSale,
	sizeInches,
	sizeRatio,
	sizeText,
	STARTER_PRODUCT,
	tenthsText,
	textToTenths
} from './price-list.ts';

describe('print sizes', () => {
	it('reads and writes tenths', () => {
		expect(textToTenths('10')).toBe(100);
		expect(textToTenths(' 29.7 ')).toBe(297);
		expect(textToTenths('0.5')).toBe(5);
		for (const bad of ['', '10.25', '-1', '1e2', '10,5', '1000', 'ten'])
			expect(textToTenths(bad), bad).toBeUndefined();
		expect(tenthsText(100)).toBe('10');
		expect(tenthsText(297)).toBe('29.7');
	});

	it('describes a size, with its name when it has one', () => {
		expect(sizeText({ label: '', unit: 'in', widthTenths: 100, heightTenths: 80 })).toBe(
			'10 × 8 in'
		);
		expect(sizeText({ label: 'A4', unit: 'cm', widthTenths: 210, heightTenths: 297 })).toBe(
			'A4 · 21 × 29.7 cm'
		);
	});

	it('gives the shape either way round, and inches for resolution', () => {
		expect(sizeRatio({ widthTenths: 100, heightTenths: 80 })).toBe(1.25);
		expect(sizeRatio({ widthTenths: 80, heightTenths: 100 })).toBe(1.25);
		expect(sizeInches({ unit: 'in', widthTenths: 60, heightTenths: 40 })).toEqual({
			width: 6,
			height: 4
		});
		const a4 = sizeInches({ unit: 'cm', widthTenths: 254, heightTenths: 127 });
		expect(a4.width).toBeCloseTo(10);
		expect(a4.height).toBeCloseTo(5);
	});
});

describe('what is on sale', () => {
	const list = {
		postagePence: 300,
		products: [
			{
				id: 'p1',
				name: 'Lustre',
				sizes: [
					{
						id: 's1',
						label: '',
						unit: 'in' as const,
						widthTenths: 60,
						heightTenths: 40,
						pricePence: 500
					},
					{
						id: 's2',
						label: '',
						unit: 'in' as const,
						widthTenths: 70,
						heightTenths: 50,
						pricePence: null
					}
				]
			},
			{
				id: 'p2',
				name: 'Unpriced',
				sizes: [
					{
						id: 's3',
						label: '',
						unit: 'in' as const,
						widthTenths: 70,
						heightTenths: 50,
						pricePence: null
					}
				]
			}
		]
	};

	it('keeps priced sizes only, and drops products left empty', () => {
		expect(hasPricedSize(list)).toBe(true);
		const sale = onSale(list);
		expect(sale.postagePence).toBe(300);
		expect(sale.products.map((p) => [p.id, p.sizes.map((s) => s.id)])).toEqual([['p1', ['s1']]]);
	});

	it('the starter list is unpriced, so nothing is on sale until prices are added', () => {
		const starter = {
			postagePence: 0,
			products: [
				{
					id: 'x',
					...STARTER_PRODUCT,
					sizes: STARTER_PRODUCT.sizes.map((s, i) => ({ id: `${i}`, ...s }))
				}
			]
		};
		expect(hasPricedSize(starter)).toBe(false);
		expect(onSale(starter).products).toEqual([]);
	});
});
