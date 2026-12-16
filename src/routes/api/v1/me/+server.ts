import { forPhotographer } from '#lib/server/data/index.ts';
import type { RequestHandler } from './$types';

/** The signed-in photographer. hooks.server.ts has already refused anyone signed out. */
export const GET: RequestHandler = async ({ locals }) => {
	const me = await forPhotographer(locals.photographerId!).photographer.get();
	return Response.json(
		{
			user: locals.user,
			photographer: {
				id: me.id,
				slug: me.slug,
				businessName: me.businessName,
				// Suspended by Delightbox (step 24): galleries offline, no new uploads.
				suspended: me.suspendedAt ? { at: me.suspendedAt, reason: me.suspendReason ?? '' } : null
			}
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
