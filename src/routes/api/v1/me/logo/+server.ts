import { apiError } from '#lib/server/auth/access.ts';
import { api, dataFor, noContent, ok } from '#lib/server/api.ts';
import { brandingView } from '#lib/server/branding.ts';
import { checkLogo, LOGO_MAX_BYTES, LOGO_MESSAGES } from '#lib/server/logo.ts';
import { randomString } from '#lib/server/ids.ts';
import { storage } from '#lib/server/storage/index.ts';
import type { RequestHandler } from './$types';

/**
 * Upload a logo: the image itself as the body (PNG, JPEG or WebP, up to 500 KB). Its type and
 * size are read from the file. Replaces any earlier logo.
 */
export const PUT: RequestHandler = api(async (event) => {
	const declared = Number(event.request.headers.get('content-length') ?? '0');
	if (declared > LOGO_MAX_BYTES)
		return apiError(413, 'rejected_file', {
			reason: 'too_large',
			message: LOGO_MESSAGES.too_large
		});
	if (!/^image\//i.test(event.request.headers.get('content-type') ?? ''))
		return apiError(415, 'unsupported_media_type', {
			expected: 'image/png, image/jpeg or image/webp'
		});
	const bytes = new Uint8Array(await event.request.arrayBuffer());
	const logo = checkLogo(bytes);
	if ('problem' in logo)
		return apiError(422, 'rejected_file', {
			reason: logo.problem,
			message: LOGO_MESSAGES[logo.problem]
		});

	const data = dataFor(event);
	const key = `${event.locals.photographerId}/brand/logo-${randomString(16)}.${logo.ext}`;
	await storage.put(key, bytes, logo.type);
	await data.photographer.setLogo({ key, width: logo.width, height: logo.height });
	return ok({ branding: brandingView(await data.photographer.get(), event.url.origin) });
});

/** Remove the logo: galleries and emails show the business name instead. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).photographer.removeLogo();
	return noContent();
});
