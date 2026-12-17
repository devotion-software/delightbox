import { apiError } from '#lib/server/auth/access.ts';
import { api, dataFor, noContent, ok } from '#lib/server/api.ts';
import { brandingView } from '#lib/server/branding.ts';
import { checkLogo, LOGO_MAX_BYTES, LOGO_MESSAGES } from '#lib/server/logo.ts';
import { looksLikeSvg, svgToLogo } from '#lib/server/logo-svg.ts';
import { randomString } from '#lib/server/ids.ts';
import { storage } from '#lib/server/storage/index.ts';
import type { RequestHandler } from './$types';

/**
 * Upload a logo: the image itself as the body (SVG, PNG, JPEG or WebP, up to 500 KB). Its type
 * and size are read from the file. An SVG is drawn into a PNG here and only the PNG is kept
 * (logo-svg.ts). Replaces any earlier logo.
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
			expected: 'image/svg+xml, image/png, image/jpeg or image/webp'
		});
	const upload = new Uint8Array(await event.request.arrayBuffer());
	if (upload.length > LOGO_MAX_BYTES)
		return apiError(413, 'rejected_file', {
			reason: 'too_large',
			message: LOGO_MESSAGES.too_large
		});
	const prepared = looksLikeSvg(upload)
		? await svgToLogo(upload)
		: ((file) => ('problem' in file ? file : { bytes: upload, file }))(checkLogo(upload));
	if ('problem' in prepared)
		return apiError(422, 'rejected_file', {
			reason: prepared.problem,
			message: LOGO_MESSAGES[prepared.problem]
		});
	const { bytes, file: logo } = prepared;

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
