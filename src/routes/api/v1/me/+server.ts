import { forPhotographer } from '#lib/server/data/index.ts';
import type { RequestHandler } from './$types';

/** The signed-in photographer. hooks.server.ts has already refused anyone signed out. */
export const GET: RequestHandler = async ({ locals }) => {
	const me = await forPhotographer(locals.photographerId!).photographer.get();
	return Response.json(
		{
			user: locals.user,
			photographer: { id: me.id, slug: me.slug, businessName: me.businessName }
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
