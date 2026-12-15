import { error } from '@sveltejs/kit';
import { DEBUG_CLIENT_IP } from '$app/env/private';
import type { RequestHandler } from './$types';

// Deploy check (docs/DEPLOY.md): shows the caller their own IP as the app sees it, to confirm
// ADDRESS_HEADER is right before rate limits rely on it. Off unless DEBUG_CLIENT_IP=1.
export const GET: RequestHandler = ({ getClientAddress, request }) => {
	if (!DEBUG_CLIENT_IP) error(404, 'Not found');
	return Response.json(
		{
			address: getClientAddress(),
			forwardedFor: request.headers.get('x-forwarded-for'),
			cfConnectingIp: request.headers.get('cf-connecting-ip')
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
