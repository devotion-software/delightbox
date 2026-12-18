import { error } from '@sveltejs/kit';
import { isCurrentFont, isCurrentLogo } from '#lib/server/data/index.ts';
import { FONT_TYPES } from '#lib/server/font-file.ts';
import { storage } from '#lib/server/storage/index.ts';
import type { RequestHandler } from './$types';

// A studio's logo (step 14) and uploaded fonts (step 15). Public, unlike photos: logos appear
// in emails opened days later, and fonts on galleries that anyone with the link can open.
// Only current files are served; their random names change with each upload, so they can be
// cached for good.

// Gallery icons (18 Dec 2026) are served the same way as logos.
const LOGO = /^(logo-[0-9a-z]{16}\.(webp|png|jpg)|icon-[0-9a-z]{16}\.png)$/;
const FONT = /^font-[0-9a-z]{16}\.(woff2|woff|ttf|otf)$/;
const ID = /^[0-9a-z]{25}$/;
const TYPES: Record<string, string> = {
	webp: 'image/webp',
	png: 'image/png',
	jpg: 'image/jpeg',
	...FONT_TYPES
};

export const GET: RequestHandler = async ({ params }) => {
	const isLogo = LOGO.test(params.file);
	if (!ID.test(params.photographer) || !(isLogo || FONT.test(params.file))) error(404, 'Not found');
	const key = `${params.photographer}/brand/${params.file}`;
	if (!(await (isLogo ? isCurrentLogo(key) : isCurrentFont(key)))) error(404, 'Not found');
	const file = await storage.get(key);
	if (!file) error(404, 'Not found');
	return new Response(file.body, {
		headers: {
			'content-type': TYPES[params.file.split('.').pop()!],
			'cache-control': 'public, max-age=31536000, immutable',
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'",
			// Fonts are only used by this site's own pages.
			...(isLogo ? {} : { 'cross-origin-resource-policy': 'same-origin' }),
			...(file.size !== null ? { 'content-length': String(file.size) } : {})
		}
	});
};
