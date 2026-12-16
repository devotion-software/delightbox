import { describe, expect, it } from 'vitest';
import {
	addMonths,
	deletedForGoodAt,
	expiresAtFor,
	expiryDay,
	longDate,
	ukToday
} from './expiry.ts';

describe('album expiry dates', () => {
	it('end at midnight UK time, in winter and in summer', () => {
		// Winter: the UK is on UTC.
		expect(expiresAtFor('2027-01-14').toISOString()).toBe('2027-01-15T00:00:00.000Z');
		// Summer: the UK is an hour ahead, so midnight there is 23:00 UTC.
		expect(expiresAtFor('2027-07-14').toISOString()).toBe('2027-07-14T23:00:00.000Z');
		// Over the clock changes (28 March and 31 October 2027).
		expect(expiresAtFor('2027-03-27').toISOString()).toBe('2027-03-28T00:00:00.000Z');
		expect(expiresAtFor('2027-03-28').toISOString()).toBe('2027-03-28T23:00:00.000Z');
		expect(expiresAtFor('2027-10-30').toISOString()).toBe('2027-10-30T23:00:00.000Z');
		expect(expiresAtFor('2027-10-31').toISOString()).toBe('2027-11-01T00:00:00.000Z');
		// Month and year ends.
		expect(expiresAtFor('2027-12-31').toISOString()).toBe('2028-01-01T00:00:00.000Z');
	});

	it('give back the day that was chosen', () => {
		for (const day of ['2027-01-14', '2027-03-28', '2027-07-14', '2027-10-31', '2028-02-29'])
			expect(expiryDay(expiresAtFor(day))).toBe(day);
	});

	it('know the UK date, which differs from UTC in summer evenings', () => {
		expect(ukToday(new Date('2027-07-14T22:59:00Z'))).toBe('2027-07-14');
		expect(ukToday(new Date('2027-07-14T23:00:00Z'))).toBe('2027-07-15');
		expect(ukToday(new Date('2027-01-14T23:59:00Z'))).toBe('2027-01-14');
	});

	it('add months within the month', () => {
		expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
		expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
		expect(addMonths('2027-08-15', 6)).toBe('2028-02-15');
		expect(addMonths('2027-12-15', 12)).toBe('2028-12-15');
	});

	it('delete 30 days after expiry, and read well', () => {
		expect(deletedForGoodAt(new Date('2027-01-15T00:00:00Z')).toISOString()).toBe(
			'2027-02-14T00:00:00.000Z'
		);
		expect(longDate('2027-03-14')).toBe('14 March 2027');
	});
});
