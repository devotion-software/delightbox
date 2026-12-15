import { api, inputs, jsonBody } from '#lib/server/api.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { sampleImage } from '#lib/server/watermarks.ts';
import type { RequestHandler } from './$types';

/**
 * A sample photo with unsaved watermark settings, drawn by the same code as the real copies.
 * JPEG; the Branding page shows it as you edit.
 */
export const POST: RequestHandler = api(async (event) => {
	const photographerId = event.locals.photographerId!;
	const body = await jsonBody(event.request, inputs.watermarkSample);
	const limit = await checkLimit('watermarkSample', { photographer: photographerId });
	if (!limit.allowed) return tooManyRequests(limit);
	const jpeg = await sampleImage(photographerId, {
		...body,
		text: body.text ?? null,
		font: body.font ?? null,
		colour: body.colour ?? null,
		logoKey: null
	});
	return new Response(new Uint8Array(jpeg), {
		headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' }
	});
});
