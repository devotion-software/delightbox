import { error, redirect } from '@sveltejs/kit';
import { accessFor, GALLERY_HEADERS } from '#lib/server/gallery-api.ts';
import { allClientPhotos, clientGallery } from '#lib/server/served-photos.ts';
import type { PageServerLoad } from './$types';

// The client gallery at its public address, drawn from the album's design.

export const load: PageServerLoad = async (event) => {
	const { params, url, setHeaders, request } = event;
	setHeaders(GALLERY_HEADERS);
	const key = params.album.slice(-8);
	const access = await accessFor(event, key);
	if (access.status === 'limited') error(429, 'Too many requests. Please wait a few minutes.');
	if (access.status === 'missing') error(404, 'Gallery not found');
	if (access.status === 'locked')
		return { locked: access.mode, gallery: null, photos: null, phone: false };

	const gallery = await clientGallery(access.gallery, key);
	// A renamed album or studio: send old links to the current address.
	if (url.pathname !== gallery.path) redirect(308, gallery.path);

	// Lay photos out for a phone or a computer before the browser can measure (it re-lays them
	// out once it has), so phones do not first show a desktop grid.
	const ua = request.headers.get('user-agent') ?? '';
	const phone = request.headers.get('sec-ch-ua-mobile') === '?1' || /Mobi|Android|iPhone/.test(ua);
	return { locked: null, gallery, photos: await allClientPhotos(access.gallery), phone };
};
