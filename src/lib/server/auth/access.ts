// Which paths need a signed-in photographer. Private by default under /api/v1: an endpoint
// is public only if listed here.

const PUBLIC_API = [
	'/api/v1/auth/', // Better Auth; it checks sessions itself where needed
	'/api/v1/health',
	'/api/v1/signup',
	'/api/v1/openapi.json',
	'/api/v1/galleries/', // client galleries: gallery-access.ts checks every request
	'/api/v1/orders/', // buyers' private order links: order-api.ts checks every request
	'/api/v1/debug/' // off unless DEBUG_CLIENT_IP=1
];

const PRIVATE_PAGES = ['/dashboard', '/albums', '/account', '/welcome'];
/**
 * Private at this exact path only. The photographer's Orders page (step 29) is /orders, while
 * /orders/{token} are buyers' private order pages, checked by their token.
 */
const PRIVATE_EXACT = ['/orders'];

const under = (path: string, prefix: string) =>
	prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix || path.startsWith(`${prefix}/`);

export type Access = 'public' | 'api' | 'page' | 'admin';

export function accessFor(path: string): Access {
	// Platform admin (step 24): a signed-in user whose email is in ADMIN_EMAILS.
	if (under(path, '/admin')) return 'admin';
	if (under(path, '/api/v1')) return PUBLIC_API.some((p) => under(path, p)) ? 'public' : 'api';
	if (PRIVATE_EXACT.includes(path.replace(/\/$/, ''))) return 'page';
	return PRIVATE_PAGES.some((p) => under(path, p)) ? 'page' : 'public';
}

export const apiError = (status: number, error: string, extra: object = {}) =>
	Response.json({ error, ...extra }, { status, headers: { 'cache-control': 'no-store' } });

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Cross-site request forgery guard. A forged request rides the visitor's cookies, so any
 * request that changes something and carries cookies must come from our own pages (Origin
 * header). Requests with a bearer token are exempt: another site cannot make a browser send
 * one. Requests without cookies (native apps signing in) have no session to abuse.
 */
export function crossSiteRefused(request: Request, origin: string) {
	if (!MUTATING.has(request.method)) return false;
	if (/^Bearer\s/i.test(request.headers.get('authorization') ?? '')) return false;
	if (!request.headers.get('cookie')) return false;
	return request.headers.get('origin') !== origin;
}
