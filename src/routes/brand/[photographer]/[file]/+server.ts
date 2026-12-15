import { error } from '@sveltejs/kit';
import { isCurrentLogo } from '#lib/server/data/index.ts';
import { storage } from '#lib/server/storage/index.ts';
import type { RequestHandler } from './$types';

// A studio's logo (step 14). Public, unlike photos: it appears in emails opened days later.
// Only a photographer's current logo is served; its random name changes with each new logo,
// so it can be cached for good.

const FILE = /^logo-[0-9a-z]{16}\.(webp|png|jpg)$/;
const ID = /^[0-9a-z]{25}$/;
const TYPES = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' } as const;

export const GET: RequestHandler = async ({ params }) => {
	if (!ID.test(params.photographer) || !FILE.test(params.file)) error(404, 'Not found');
	const key = `${params.photographer}/brand/${params.file}`;
	if (!(await isCurrentLogo(key))) error(404, 'Not found');
	const file = await storage.get(key);
	if (!file) error(404, 'Not found');
	const ext = params.file.split('.').pop() as keyof typeof TYPES;
	return new Response(file.body, {
		headers: {
			'content-type': TYPES[ext],
			'cache-control': 'public, max-age=31536000, immutable',
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'",
			...(file.size !== null ? { 'content-length': String(file.size) } : {})
		}
	});
};
