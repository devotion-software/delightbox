import { describe, expect, it } from 'vitest';
import type { Event } from '@sentry/sveltekit';
import {
	scrub,
	scrubBreadcrumb,
	scrubEvent,
	scrubIds,
	scrubSpan,
	tracesSampleRate
} from './sentry.ts';

const ID = 'a1b2c3d4e5f6g7h8i9j0k1l2m'; // 25, like an album or photo ID
const TOKEN = 'Ab3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF'; // 32, like an invite or order link token

describe('scrub', () => {
	it.each([
		['/harbour-light/smith-wedding-ab12cd34', '/harbour-light/:gallery'],
		[
			'https://delightbox.app/harbour-light/smith-wedding-ab12cd34?pin=1234',
			'https://delightbox.app/harbour-light/:gallery'
		],
		['/harbour-light/smith-wedding-ab12cd34/photo', '/harbour-light/:gallery/photo'],
		['/api/v1/galleries/ab12cd34/photos/' + ID, '/api/v1/galleries/:key/photos/:token'],
		['/report/ab12cd34', '/report/:key'],
		[`/i/${TOKEN}`, '/i/:token'],
		[`/orders/${TOKEN}`, '/orders/:token'],
		[`/api/v1/albums/${ID}/uploads`, '/api/v1/albums/:token/uploads'],
		[
			`https://bucket.r2.example/${ID}/${ID}/${ID}/original.jpg?X-Amz-Signature=abc`,
			'https://bucket.r2.example/:token/:token/:token/original.jpg'
		],
		['/[studio]/[album=galleryAddress]', '/[studio]/[album=galleryAddress]'],
		['/albums/import', '/albums/import'],
		['/harbour-light', '/harbour-light'],
		['/account/portfolio', '/account/portfolio']
	])('%s → %s', (input, out) => {
		expect(scrub(input)).toBe(out);
	});

	it('passes empty values through', () => {
		expect(scrub(undefined)).toBeUndefined();
		expect(scrub('')).toBe('');
	});
});

describe('scrubIds (messages)', () => {
	it('removes emails, invite codes and tokens but keeps question marks', () => {
		expect(scrubIds('Send to sam.o@example.co.uk failed? Retry')).toBe(
			'Send to :email failed? Retry'
		);
		expect(scrubIds('Invite ABCD-EFGH-JKLM used')).toBe('Invite :code used');
		expect(scrubIds(`No album ${ID}`)).toBe('No album :token');
		expect(scrubIds('select * from photo where id = ?')).toBe('select * from photo where id = ?');
	});
});

describe('scrubEvent', () => {
	it('keeps only safe request fields and the user ID', () => {
		const event: Event = {
			request: {
				method: 'POST',
				url: 'https://delightbox.app/harbour-light/smith-wedding-ab12cd34?x=1',
				query_string: 'x=1',
				cookies: { session: 'abc' },
				data: { pin: '1234', email: 'client@example.test' },
				headers: { cookie: 'session=abc', 'user-agent': 'Firefox' }
			},
			user: { id: 'u1', email: 'sam@example.test', ip_address: '1.2.3.4' },
			transaction: '/harbour-light/smith-wedding-ab12cd34',
			extra: { message: 'sending to client@example.test', count: 3 }
		};
		expect(scrubEvent(event)).toMatchObject({
			request: {
				method: 'POST',
				url: 'https://delightbox.app/harbour-light/:gallery',
				headers: { 'user-agent': 'Firefox' }
			},
			user: { id: 'u1' },
			transaction: '/harbour-light/:gallery',
			extra: { message: 'sending to :email', count: 3 }
		});
		expect(event.request).not.toHaveProperty('cookies');
		expect(event.request).not.toHaveProperty('query_string');
		expect(event.request).not.toHaveProperty('data');
		expect(event.user).toEqual({ id: 'u1' });
	});

	it('drops a user with no ID', () => {
		expect(scrubEvent({ user: { email: 'sam@example.test' } }).user).toBeUndefined();
	});

	it('scrubs breadcrumbs, spans, trace data, messages and exception messages', () => {
		const event = scrubEvent({
			message: 'Code email to client@example.test failed',
			breadcrumbs: [
				{ category: 'navigation', data: { from: '/s/smith-wedding-ab12cd34', to: '/s', n: 2 } }
			],
			spans: [
				{
					span_id: '1',
					trace_id: '2',
					start_timestamp: 0,
					description: `GET /api/v1/albums/${ID}?q=1`,
					data: { 'url.full': `https://delightbox.app/i/${TOKEN}` }
				}
			],
			contexts: {
				trace: { trace_id: '2', span_id: '1', data: { 'http.target': `/orders/${TOKEN}` } }
			},
			exception: { values: [{ type: 'Error', value: `No photo ${ID}? Odd` }] }
		} as unknown as Event);
		expect(event.message).toBe('Code email to :email failed');
		expect(event.breadcrumbs![0].data).toEqual({ from: '/s/:gallery', to: '/s', n: 2 });
		expect(event.spans![0].description).toBe('GET /api/v1/albums/:token');
		expect(event.spans![0].data).toEqual({ 'url.full': 'https://delightbox.app/i/:token' });
		expect(event.contexts!.trace!.data).toEqual({ 'http.target': '/orders/:token' });
		expect(event.exception!.values![0].value).toBe('No photo :token? Odd');
	});

	it('scrubs breadcrumb messages', () => {
		expect(scrubBreadcrumb({ message: `fetch /i/${TOKEN}?a=b` }).message).toBe('fetch /i/:token');
	});
});

describe('scrubSpan', () => {
	it('scrubs the name and string attributes, and drops IPs, query strings and headers', () => {
		const span = scrubSpan({
			name: 'GET /harbour-light/smith-wedding-ab12cd34',
			status: 'ok',
			attributes: {
				'url.full': `https://delightbox.app/api/v1/albums/${ID}?x=1`,
				'url.path': { value: '/report/ab12cd34', type: 'string' },
				'http.response.status_code': 200,
				'url.query': 'pin=1234',
				'user.ip_address': { value: '1.2.3.4', type: 'string' },
				'http.request.header.cookie': 'session=abc',
				'http.request.header.authorization': 'Bearer x',
				'db.query.text': {
					value: 'select `id` from `album` where `id` = ? limit ?',
					type: 'string'
				}
			}
		});
		expect(span).toEqual({
			name: 'GET /harbour-light/:gallery',
			status: 'ok',
			attributes: {
				'url.full': 'https://delightbox.app/api/v1/albums/:token',
				'url.path': { value: '/report/:key', type: 'string' },
				'http.response.status_code': 200,
				'db.query.text': {
					value: 'select `id` from `album` where `id` = ? limit ?',
					type: 'string'
				}
			}
		});
	});
});

describe('tracesSampleRate', () => {
	it.each([
		[undefined, 0.1],
		['', 0.1],
		['0', 0],
		['0.25', 0.25],
		['1', 1],
		['2', 0.1],
		['lots', 0.1]
	])('%s → %s', (input, out) => {
		expect(tracesSampleRate(input)).toBe(out);
	});
});
