import { apiError } from '#lib/server/auth/access.ts';
import { api, dataFor, ok } from '#lib/server/api.ts';
import { fontView } from '#lib/server/branding.ts';
import { MAX_FONTS } from '#lib/server/data/index.ts';
import { checkFont, FONT_MAX_BYTES, FONT_MESSAGES, FONT_TYPES } from '#lib/server/font-file.ts';
import { randomString } from '#lib/server/ids.ts';
import { storage } from '#lib/server/storage/index.ts';
import type { RequestHandler } from './$types';

// Uploaded fonts (step 15).

export const GET: RequestHandler = api(async (event) => {
	const fonts = await dataFor(event).fonts.list();
	return ok({ fonts: fonts.map(fontView) });
});

/**
 * Upload a font: the file itself as the body (WOFF2, WOFF, TTF or OTF, up to 500 KB), with
 * `?name=` and `?licence=confirmed` (the photographer confirms they may use it on the web).
 */
export const POST: RequestHandler = api(async (event) => {
	const params = event.url.searchParams;
	if (params.get('licence') !== 'confirmed')
		return apiError(400, 'licence_needed', {
			message: 'Confirm you have a licence to use this font on the web.'
		});
	const name = (params.get('name') ?? '').trim();
	if (!name || name.length > 60)
		return apiError(400, 'invalid_input', {
			issues: [{ path: ['name'], message: 'Give the font a name of up to 60 characters' }]
		});
	const declared = Number(event.request.headers.get('content-length') ?? '0');
	if (declared > FONT_MAX_BYTES)
		return apiError(413, 'rejected_file', {
			reason: 'too_large',
			message: FONT_MESSAGES.too_large
		});
	const type = event.request.headers.get('content-type') ?? '';
	if (!/^(font\/|application\/(octet-stream|font-woff|x-font-))/i.test(type))
		return apiError(415, 'unsupported_media_type', {
			expected: 'font/woff2, font/woff, font/ttf, font/otf or application/octet-stream'
		});

	const data = dataFor(event);
	if ((await data.fonts.list()).length >= MAX_FONTS)
		return apiError(409, 'font_limit', { message: `You can upload up to ${MAX_FONTS} fonts.` });
	const bytes = new Uint8Array(await event.request.arrayBuffer());
	const font = checkFont(bytes);
	if ('problem' in font)
		return apiError(422, 'rejected_file', {
			reason: font.problem,
			message: FONT_MESSAGES[font.problem]
		});

	const key = `${event.locals.photographerId}/brand/font-${randomString(16)}.${font.format}`;
	await storage.put(key, bytes, FONT_TYPES[font.format]);
	let id: string;
	try {
		id = await data.fonts.create({ name, key, format: font.format, size: bytes.length });
	} catch (e) {
		await storage.remove([key]).catch(() => {});
		throw e;
	}
	const row = (await data.fonts.list()).find((f) => f.id === id)!;
	return ok({ font: fontView(row) }, 201);
});
