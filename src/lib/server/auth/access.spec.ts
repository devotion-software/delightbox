import { describe, expect, it } from 'vitest';
import { accessFor } from './access.ts';

describe('accessFor', () => {
	it.each([
		['/', 'public'],
		['/signin', 'public'],
		['/studio/wedding-abc12345', 'public'],
		['/dashboard', 'page'],
		['/dashboard/albums/1', 'page'],
		['/account/security', 'page'],
		['/dashboards', 'public'],
		['/api/v1/me', 'api'],
		['/api/v1/albums', 'api'],
		['/api/v1/anything-new', 'api'],
		['/api/v1/health', 'public'],
		['/api/v1/healthz', 'api'],
		['/api/v1/signup', 'public'],
		['/api/v1/auth/get-session', 'public'],
		['/api/v1/openapi.json', 'public'],
		['/api/v1/debug/client-ip', 'public']
	])('%s → %s', (path, expected) => {
		expect(accessFor(path)).toBe(expected);
	});
});
