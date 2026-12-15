// Which paths need a signed-in photographer. Private by default under /api/v1: an endpoint
// is public only if listed here.

const PUBLIC_API = [
	'/api/v1/auth/', // Better Auth; it checks sessions itself where needed
	'/api/v1/health',
	'/api/v1/signup',
	'/api/v1/openapi.json',
	'/api/v1/debug/' // off unless DEBUG_CLIENT_IP=1
];

const PRIVATE_PAGES = ['/dashboard', '/account', '/welcome'];

const under = (path: string, prefix: string) =>
	prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix || path.startsWith(`${prefix}/`);

export type Access = 'public' | 'api' | 'page';

export function accessFor(path: string): Access {
	if (under(path, '/api/v1')) return PUBLIC_API.some((p) => under(path, p)) ? 'public' : 'api';
	return PRIVATE_PAGES.some((p) => under(path, p)) ? 'page' : 'public';
}

export const apiError = (status: number, error: string, extra: object = {}) =>
	Response.json({ error, ...extra }, { status, headers: { 'cache-control': 'no-store' } });
