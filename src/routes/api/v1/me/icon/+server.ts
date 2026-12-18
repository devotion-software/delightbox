import { apiError } from '#lib/server/auth/access.ts';
import { api, dataFor, noContent, ok } from '#lib/server/api.ts';
import { brandingView } from '#lib/server/branding.ts';
import { ICON_MAX_BYTES, ICON_MESSAGES, makeIcon } from '#lib/server/icon.ts';
import { randomString } from '#lib/server/ids.ts';
import { storage } from '#lib/server/storage/index.ts';
import type { RequestHandler } from './$types';

/**
 * Upload the browser-tab icon for your galleries: the image itself as the body (SVG, PNG, JPEG
 * or WebP, up to 500 KB). It is drawn into a 256px square PNG and only that is kept. Replaces
 * any earlier icon.
 */
export const PUT: RequestHandler = api(async (event) => {
	const declared = Number(event.request.headers.get('content-length') ?? '0');
	const tooLarge = () =>
		apiError(413, 'rejected_file', { reason: 'too_large', message: ICON_MESSAGES.too_large });
	if (declared > ICON_MAX_BYTES) return tooLarge();
	if (!/^image\//i.test(event.request.headers.get('content-type') ?? ''))
		return apiError(415, 'unsupported_media_type', {
			expected: 'image/svg+xml, image/png, image/jpeg or image/webp'
		});
	const upload = new Uint8Array(await event.request.arrayBuffer());
	if (upload.length > ICON_MAX_BYTES) return tooLarge();
	const icon = await makeIcon(upload);
	if ('problem' in icon)
		return apiError(422, 'rejected_file', {
			reason: icon.problem,
			message: ICON_MESSAGES[icon.problem]
		});
	const data = dataFor(event);
	const key = `${event.locals.photographerId}/brand/icon-${randomString(16)}.png`;
	await storage.put(key, icon, 'image/png');
	await data.photographer.setIcon(key);
	return ok({ branding: brandingView(await data.photographer.get(), event.url.origin) });
});

/** Remove the icon: galleries show the Delightbox icon. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).photographer.removeIcon();
	return noContent();
});
