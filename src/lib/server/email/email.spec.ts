import { describe, expect, it } from 'vitest';
import { parseAddress } from './mailpit.ts';
import { budget, DEFAULT_QUOTA, nextUtcMidnight, nextUtcMonth } from './quota.ts';
import { mapResendError } from './resend.ts';
import { escapeHtml, expiryWarningEmail, testEmail } from './templates.ts';
import { backoffMs } from './worker.ts';

describe('quota', () => {
	it('keeps the reserve for sign-in codes', () => {
		expect(budget({ today: 0, month: 0 }, DEFAULT_QUOTA)).toEqual({ urgent: 100, normal: 80 });
		expect(budget({ today: 80, month: 80 }, DEFAULT_QUOTA)).toEqual({ urgent: 20, normal: 0 });
		expect(budget({ today: 100, month: 100 }, DEFAULT_QUOTA)).toEqual({ urgent: 0, normal: 0 });
		expect(budget({ today: 0, month: 2800 }, DEFAULT_QUOTA)).toEqual({ urgent: 100, normal: 0 });
	});

	it('treats 0 as no limit', () => {
		const paid = { daily: 0, monthly: 50_000, dailyReserve: 0, monthlyReserve: 500 };
		expect(budget({ today: 5000, month: 100 }, paid)).toEqual({ urgent: 49_900, normal: 49_400 });
	});

	it('resets at UTC midnight and on the 1st, across year end', () => {
		expect(nextUtcMidnight(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe(
			'2027-01-01T00:00:00.000Z'
		);
		expect(nextUtcMonth(new Date('2026-12-15T10:00:00Z')).toISOString()).toBe(
			'2027-01-01T00:00:00.000Z'
		);
	});
});

describe('Resend errors', () => {
	const err = (name: string, statusCode: number | null = 400) => ({
		name,
		message: 'm',
		statusCode
	});

	it.each([
		['daily_quota_exceeded', 'daily_quota'],
		['monthly_quota_exceeded', 'monthly_quota'],
		['rate_limit_exceeded', 'retry'],
		['application_error', 'retry'],
		['concurrent_idempotent_requests', 'retry'],
		['validation_error', 'permanent'],
		['invalid_from_address', 'permanent'],
		['invalid_api_key', 'permanent']
	])('%s → %s', (name, kind) => {
		expect(
			mapResendError(err(name, name.includes('quota') || name.startsWith('rate') ? 429 : 400), null)
		).toMatchObject({
			ok: false,
			kind
		});
	});

	it('retries unknown server errors and reads retry-after', () => {
		expect(mapResendError(err('something_new', 503), { 'retry-after': '7' })).toEqual({
			ok: false,
			kind: 'retry',
			message: 'something_new: m',
			retryAfterSeconds: 7
		});
	});
});

describe('templates', () => {
	it('escapes values', () => {
		expect(escapeHtml(`<script>"x" & 'y'</script>`)).toBe(
			'&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;'
		);
		expect(testEmail('<b>Amelia</b>').html).toContain('&lt;b&gt;Amelia&lt;/b&gt;');
		expect(testEmail('<b>Amelia</b>').html).not.toContain('<b>Amelia');
	});
});

describe('misc', () => {
	it('parses sender addresses', () => {
		expect(parseAddress('Delightbox <hello@example.com>')).toEqual({
			Email: 'hello@example.com',
			Name: 'Delightbox'
		});
		expect(parseAddress('"North Light" <a@b.co>')).toEqual({
			Email: 'a@b.co',
			Name: 'North Light'
		});
		expect(parseAddress('a@b.co')).toEqual({ Email: 'a@b.co' });
	});

	it('backs off exponentially up to an hour', () => {
		expect([1, 2, 3, 10].map(backoffMs)).toEqual([30_000, 60_000, 120_000, 3_600_000]);
	});
});

describe('expiry warning email', () => {
	it('names the album, its last day and its deletion day, escaped', () => {
		const email = expiryWarningEmail({
			appName: 'Delightbox',
			album: 'Rosa & <Theo>',
			lastDay: '14 March 2027',
			deletedOn: '14 April 2027',
			url: 'https://delightbox.app/albums/abc'
		});
		expect(email.subject).toBe('Rosa & <Theo> expires on 14 March 2027');
		expect(email.html).toContain('Rosa &amp; &lt;Theo&gt;');
		expect(email.html).not.toContain('<Theo>');
		expect(email.html).toContain('href="https://delightbox.app/albums/abc"');
		expect(email.text).toContain('until the end of 14 March 2027 (UK time)');
		expect(email.text).toContain('on 14 April 2027 the album and its photos are deleted');
	});
});
