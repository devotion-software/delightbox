import { describe, expect, it } from 'vitest';
import { accessFor, crossSiteRefused } from './access.ts';

describe('accessFor', () => {
	it.each([
		['/', 'public'],
		['/signin', 'public'],
		['/studio/wedding-abc12345', 'public'],
		['/dashboard', 'page'],
		['/dashboard/albums/1', 'page'],
		['/account/security', 'page'],
		['/dashboards', 'public'],
		['/admin', 'admin'],
		['/admin/accounts/abc', 'admin'],
		['/administrator', 'public'],
		['/albums/abc', 'page'],
		['/api/v1/me', 'api'],
		['/api/v1/albums', 'api'],
		['/api/v1/anything-new', 'api'],
		['/api/v1/health', 'public'],
		['/api/v1/healthz', 'api'],
		['/api/v1/signup', 'public'],
		['/api/v1/auth/get-session', 'public'],
		['/api/v1/openapi.json', 'public'],
		['/api/v1/debug/client-ip', 'public'],
		['/orders', 'page'],
		['/orders/', 'page'],
		['/orders/AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'public'],
		['/ordersx', 'public'],
		['/api/v1/me/orders', 'api'],
		['/api/v1/me/orders/abc/refund', 'api'],
		['/api/v1/orders/AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'public']
	])('%s → %s', (path, expected) => {
		expect(accessFor(path)).toBe(expected);
	});
});

describe('crossSiteRefused', () => {
	const origin = 'https://gallery.example';
	const req = (method: string, headers: Record<string, string>) =>
		new Request(`${origin}/api/v1/albums/x`, { method, headers });

	it('refuses a cookie request from another site or with no Origin', () => {
		expect(
			crossSiteRefused(req('POST', { cookie: 's=1', origin: 'https://evil.example' }), origin)
		).toBe(true);
		expect(crossSiteRefused(req('DELETE', { cookie: 's=1' }), origin)).toBe(true);
		expect(crossSiteRefused(req('POST', { cookie: 's=1', origin: 'null' }), origin)).toBe(true);
	});

	it('allows our own pages, reads, bearer tokens and cookie-less requests', () => {
		expect(crossSiteRefused(req('POST', { cookie: 's=1', origin }), origin)).toBe(false);
		expect(crossSiteRefused(req('GET', { cookie: 's=1' }), origin)).toBe(false);
		expect(
			crossSiteRefused(req('DELETE', { cookie: 's=1', authorization: 'Bearer abc' }), origin)
		).toBe(false);
		expect(crossSiteRefused(req('POST', {}), origin)).toBe(false);
	});
});
