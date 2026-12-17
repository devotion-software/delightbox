import { describe, expect, it } from 'vitest';
import {
	cropPpi,
	cropProblem,
	fullCrop,
	moveCrop,
	orientationOf,
	pricePrints,
	SOFT_PPI,
	zoomCrop,
	zoomOf,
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

describe('crops', () => {
	const tenByEight = { label: '', unit: 'in' as const, widthTenths: 100, heightTenths: 80 };
	const wide = { width: 6000, height: 4000 };

	it('starts as the biggest centred crop of the print shape, turned to match the photo', () => {
		expect(orientationOf(wide)).toBe('landscape');
		expect(orientationOf({ width: 4000, height: 6000 })).toBe('portrait');
		const c = fullCrop(wide, tenByEight, 'landscape');
		// 3:2 photo, 5:4 print: full height, 5/4 × 4000 = 5000 of 6000 wide.
		expect(c.h).toBe(1);
		expect(c.w).toBeCloseTo(5000 / 6000);
		expect(c.x).toBeCloseTo(500 / 6000);
		expect(c.y).toBe(0);
		const p = fullCrop(wide, tenByEight, 'portrait');
		// Portrait 4:5 on a 3:2 photo: 3200 × 4000.
		expect(p.h).toBe(1);
		expect(p.w).toBeCloseTo(3200 / 6000);
		expect(cropProblem(c, wide, tenByEight)).toBeNull();
		expect(cropProblem(p, wide, tenByEight)).toBeNull();
	});

	it('moves and zooms without leaving the photo', () => {
		const full = fullCrop(wide, tenByEight, 'landscape');
		expect(moveCrop(full, 1, 1)).toEqual({ ...full, x: 1 - full.w, y: 0 });
		expect(moveCrop(full, -1, 0).x).toBe(0);
		const zoomed = zoomCrop(full, 2, full);
		expect(zoomed.w).toBeCloseTo(full.w / 2);
		expect(zoomOf(zoomed, full)).toBeCloseTo(2);
		// Centred zoom keeps the centre.
		expect(zoomed.x + zoomed.w / 2).toBeCloseTo(full.x + full.w / 2);
		// No further out than the biggest crop, no further in than a tenth of it.
		expect(zoomCrop(zoomed, 0.1, full).w).toBeCloseTo(full.w);
		expect(zoomCrop(full, 100, full).w).toBeCloseTo(full.w / 10);
		// Zooming out from a corner stays inside.
		const corner = moveCrop(zoomed, 1, 1);
		const out = zoomCrop(corner, 0.8, full);
		expect(out.x + out.w).toBeLessThanOrEqual(1 + 1e-9);
		expect(out.y + out.h).toBeLessThanOrEqual(1 + 1e-9);
		expect(cropProblem(out, wide, tenByEight)).toBeNull();
	});

	it('refuses crops outside the photo, the wrong shape, or too small', () => {
		const full = fullCrop(wide, tenByEight, 'landscape');
		expect(cropProblem({ ...full, x: -0.1 }, wide, tenByEight)).toMatch(/outside/);
		expect(cropProblem({ ...full, x: 0.5 }, wide, tenByEight)).toMatch(/outside/);
		expect(cropProblem({ x: 0, y: 0, w: 1, h: 1 }, wide, tenByEight)).toMatch(/shape/);
		expect(cropProblem({ ...full, w: Number.NaN }, wide, tenByEight)).toMatch(/rectangle/);
		const tiny = { x: 0, y: 0, w: full.w / 20, h: full.h / 20 };
		expect(cropProblem(tiny, wide, tenByEight)).toMatch(/small/);
	});

	it('works out pixels per inch for the warning', () => {
		const full = fullCrop(wide, tenByEight, 'landscape');
		// 5000 pixels over 10 inches.
		expect(cropPpi(wide, full, tenByEight)).toBeCloseTo(500);
		const zoomed = zoomCrop(full, 4, full);
		expect(cropPpi(wide, zoomed, tenByEight)).toBeCloseTo(125);
		expect(cropPpi(wide, zoomed, tenByEight)).toBeLessThan(SOFT_PPI);
	});
});

describe('pricing prints', () => {
	const sale = {
		postagePence: 350,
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
			}
		]
	};
	const photos = [{ id: 'a', width: 3000, height: 2000 }];
	const crop = fullCrop(photos[0], sale.products[0].sizes[0], 'landscape');

	it('prices each line by quantity and adds postage once', () => {
		const q = pricePrints(sale, photos, [
			{ id: 'l1', photoId: 'a', sizeId: 's1', quantity: 3, crop },
			{ id: 'l2', photoId: 'a', sizeId: 's1', quantity: 1, crop }
		]);
		expect(q.lines.map((l) => [l.id, l.unitPence, l.pence, l.productName])).toEqual([
			['l1', 500, 1500, 'Lustre'],
			['l2', 500, 500, 'Lustre']
		]);
		expect(q.postagePence).toBe(350);
		expect(q.totalPence).toBe(2350);
		expect(q.dropped).toEqual([]);
	});

	it('leaves out lines whose photo or size has gone, or whose crop does not fit', () => {
		const q = pricePrints(sale, photos, [
			{ id: 'gone', photoId: 'zzz', sizeId: 's1', quantity: 1, crop },
			{ id: 'unpriced', photoId: 'a', sizeId: 's2', quantity: 1, crop },
			{ id: 'nosize', photoId: 'a', sizeId: 'nope', quantity: 1, crop },
			{ id: 'square', photoId: 'a', sizeId: 's1', quantity: 1, crop: { x: 0, y: 0, w: 0.5, h: 1 } }
		]);
		expect(q.lines).toEqual([]);
		expect(q.dropped).toEqual([
			{ id: 'gone', reason: 'photo' },
			{ id: 'unpriced', reason: 'size' },
			{ id: 'nosize', reason: 'size' },
			{ id: 'square', reason: 'crop' }
		]);
		// No prints, no postage.
		expect(q.postagePence).toBe(0);
		expect(q.totalPence).toBe(0);
	});
});
