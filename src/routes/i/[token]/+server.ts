import { error, redirect } from '@sveltejs/kit';
import { clientAccess, findGalleryByKey } from '#lib/server/data/index.ts';
import { startSession } from '#lib/server/client-unlock.ts';
import { galleryPath } from '#lib/server/gallery-access.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { INVITE_TOKEN_LENGTH, sha256 } from '#lib/server/secrets.ts';
import type { RequestHandler } from './$types';

// A private invite link (access mode "invite only, invite link"). Opening it signs this
// browser in to the album for 30 days, then goes to the gallery's normal address.

const TOKEN = new RegExp(`^[0-9a-z]{${INVITE_TOKEN_LENGTH}}$`);

export const GET: RequestHandler = async (event) => {
	const ip = event.getClientAddress();
	const browsing = await checkLimit('galleryView', { ip });
	if (!browsing.allowed) error(429, 'Too many requests. Please wait a few minutes.');

	const token = event.params.token;
	const key = TOKEN.test(token) ? await clientAccess.keyForInviteLink(sha256(token)) : null;
	const gallery = key ? await findGalleryByKey(key) : null;
	if (!key || !gallery) {
		const guess = await checkLimit('galleryKeyGuess', { ip });
		if (!guess.allowed) error(429, 'Too many requests. Please wait a few minutes.');
		error(404, 'This link no longer works. Please ask your photographer for a new one.');
	}
	await startSession(event, gallery, key, 'link');
	event.setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
	redirect(303, galleryPath(gallery.studioSlug, gallery.slug, key));
};
