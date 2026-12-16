import { describe, expect, it } from 'vitest';
import {
	averageSoFar,
	billForAverage,
	billPence,
	costOfAdding,
	estimatePence,
	formatPence,
	GB
} from './billing.ts';

describe('monthly bill', () => {
	it('matches the table in the spec', () => {
		expect(billForAverage(1 * GB)).toBe(0);
		expect(billForAverage(10 * GB)).toBe(100);
		expect(billForAverage(21 * GB)).toBe(100);
		expect(billForAverage(100 * GB)).toBe(495);
		expect(billForAverage(500 * GB)).toBe(2495);
	});

	it('is free up to 1 GB, then at least £1', () => {
		expect(billForAverage(0)).toBe(0);
		expect(billForAverage(GB - 1)).toBe(0);
		expect(billForAverage(GB + 1)).toBe(100);
		expect(billForAverage(1.5 * GB)).toBe(100);
	});

	it('charges fractions of a GB and rounds to the nearest penny, halves up', () => {
		// 22.1 GB: 21.1 × 5 = 105.5p → 106p
		expect(billForAverage(22.1 * GB)).toBe(106);
		// 22.09 GB: 105.45p → 105p
		expect(billForAverage(22.09 * GB)).toBe(105);
		// 101.3 GB: 501.5p → 502p
		expect(billForAverage(101.3 * GB)).toBe(502);
	});

	it('averages over the whole month, counting days at zero', () => {
		// 100 GB for 15 of 30 days, nothing before: average 50 GB → 245p.
		const byteDays = BigInt(100 * GB) * 15n;
		expect(billPence(byteDays, 30)).toBe(245);
		// Huge accounts keep exact arithmetic: 50 TB all month.
		expect(billPence(BigInt(50_000 * GB) * 31n, 31)).toBe(249_995);
	});
});

describe('this month so far', () => {
	const month = { days: 30, daily: [40 * GB, 40 * GB], storedBytes: 40 * GB };

	it('estimates the bill if storage stays as it is', () => {
		expect(estimatePence(month)).toBe(195);
		expect(averageSoFar(month)).toBe(40 * GB);
		// Added today and kept: the rest of the month counts it.
		expect(estimatePence({ ...month, storedBytes: 70 * GB })).toBe(
			billPence(BigInt(80 * GB) + BigInt(70 * GB) * 28n, 30)
		);
	});

	it('previews the cost of an upload', () => {
		const cost = costOfAdding(month, 6.8 * GB);
		expect(cost.monthlyPence).toBe(34);
		// 28 of 30 days remain: a little less this month.
		expect(cost.thisMonthPence).toBe(32);
		// Crossing 1 GB costs the minimum.
		const empty = { days: 31, daily: [0], storedBytes: 0 };
		expect(costOfAdding(empty, 2 * GB).monthlyPence).toBe(100);
		expect(costOfAdding(empty, 0.5 * GB).monthlyPence).toBe(0);
	});

	it('formats pence', () => {
		expect(formatPence(0)).toBe('£0.00');
		expect(formatPence(34)).toBe('34p');
		expect(formatPence(185)).toBe('£1.85');
		expect(formatPence(2495)).toBe('£24.95');
	});
});
