import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { billPence, GB } from '../../billing.ts';
import { billingView, dailyValues, monthDays } from '../billing.ts';
import { photo, photographer, usageSnapshot } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';

// Usage sampling and the month's figures (step 21).

const env = testDataLayer();
afterAll(() => env.pool.end());

const snapshots = (photographerId: string) =>
	env.db
		.select({ day: usageSnapshot.day, bytes: usageSnapshot.bytes })
		.from(usageSnapshot)
		.where(eq(usageSnapshot.photographerId, photographerId));

describe('usage samples', () => {
	it('records each account once a day: finished originals, deleted albums included', async () => {
		const a = await makeAccount(env, 'Sampled');
		const b = await makeAccount(env, 'Sampled too');
		// A's main album goes to Recently deleted: its files are still stored, and billed.
		await a.me.albums.delete(a.albumId);
		await env.db
			.update(photo)
			.set({ originalBytes: 3 * GB })
			.where(and(eq(photo.photographerId, b.id), eq(photo.id, b.photoIds[0])));

		env.clock.now = new Date('2027-03-10T00:30:00Z');
		expect(await env.data.housekeeping.sampleUsage()).toBeGreaterThanOrEqual(2);
		// Four finished 20 MB photos; the unfinished upload does not count.
		expect(await snapshots(a.id)).toEqual([{ day: '2027-03-10', bytes: 80_000_000 }]);
		expect(await snapshots(b.id)).toEqual([{ day: '2027-03-10', bytes: 3 * GB + 60_000_000 }]);

		// Later the same day: nothing new, and the first value stays.
		await env.db.delete(photo).where(eq(photo.photographerId, a.id));
		env.clock.now = new Date('2027-03-10T13:00:00Z');
		await env.data.housekeeping.sampleUsage();
		expect(await snapshots(a.id)).toEqual([{ day: '2027-03-10', bytes: 80_000_000 }]);

		// The next UK day (summer time starts on 28 March; this is still winter).
		env.clock.now = new Date('2027-03-11T00:10:00Z');
		await env.data.housekeeping.sampleUsage();
		expect((await snapshots(a.id)).find((s) => s.day === '2027-03-11')?.bytes).toBe(0);
		env.clock.now = new Date();
	});
});

describe('the month so far', () => {
	it('fills a missed day with the day before, and days before the account with zero', () => {
		const filled = dailyValues('2027-03', 6, {
			before: null,
			rows: [
				{ day: '2027-03-03', bytes: 5 },
				{ day: '2027-03-05', bytes: 9 }
			]
		});
		expect(filled).toEqual([0, 0, 5, 5, 9, 9]);
		expect(
			dailyValues('2027-03', 2, { before: { day: '2027-02-27', bytes: 7 }, rows: [] })
		).toEqual([7, 7]);
		expect(monthDays('2028-02')).toEqual({ first: '2028-02-01', last: '2028-02-29', days: 29 });
	});

	it('estimates this month and bills past months from the samples', async () => {
		const a = await makeAccount(env, 'Billed');
		// The account was made in January; 40 GB all February, 40 GB on 1-9 March.
		const insert = (day: string, bytes: number) =>
			env.db
				.insert(usageSnapshot)
				.values({ photographerId: a.id, day, bytes, takenAt: new Date() });
		for (let d = 1; d <= 28; d++) await insert(`2027-02-${String(d).padStart(2, '0')}`, 40 * GB);
		for (let d = 1; d <= 9; d++) await insert(`2027-03-0${d}`, 40 * GB);
		await env.db
			.update(photographer)
			.set({ createdAt: new Date('2027-01-20T10:00:00Z') })
			.where(eq(photographer.id, a.id));

		// 10 March, not sampled yet: today counts what is stored now (80 MB).
		const view = await billingView(a.me, { now: new Date('2027-03-10T09:00:00Z') });
		expect(view.current).toMatchObject({
			month: '2027-03',
			days: 31,
			daysSoFar: 10,
			storedBytes: 80_000_000
		});
		expect(view.current.daily.slice(-2)).toEqual([40 * GB, 80_000_000]);
		const byteDays = BigInt(40 * GB) * 9n + BigInt(80_000_000) * 22n;
		expect(view.current.estimatePence).toBe(billPence(byteDays, 31));
		// No invoices sent for these months: the sums alone.
		const none = { status: null, number: null, hostedUrl: null, pdfUrl: null };
		expect(view.months).toEqual([
			{ month: '2027-02', averageBytes: 40 * GB, pence: 195, ...none },
			{ month: '2027-01', averageBytes: 0, pence: 0, ...none }
		]);
		expect(view.prices).toEqual({ freeBytes: GB, pencePerGb: 5, minimumPence: 100 });

		// Another account's samples are not read.
		const other = await makeAccount(env, 'Not billed');
		const theirs = await billingView(other.me, { now: new Date('2027-03-10T09:00:00Z') });
		expect(theirs.current.daily.every((v) => v === 0 || v === 80_000_000)).toBe(true);
	});
});
