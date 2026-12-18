import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { textOn } from '#lib/design/colour.ts';
import { logoView } from '#lib/server/branding.ts';
import { iconPath } from '#lib/server/icon.ts';
import {
	requestCode,
	unlockWithSecret,
	verifyCode,
	type UnlockOutcome
} from '#lib/server/client-unlock.ts';
import { favouritesFor } from '#lib/server/favourites.ts';
import { accessFor, GALLERY_HEADERS } from '#lib/server/gallery-api.ts';
import { allClientPhotos, clientGallery } from '#lib/server/served-photos.ts';
import type { Actions, PageServerLoad } from './$types';

// The client gallery at its public address, drawn from the album's design. Protected albums
// show a plain locked page first (step 13): the studio name and one form, nothing about the album.

const keyOf = (album: string) => album.slice(-8);

export const load: PageServerLoad = async (event) => {
	const { params, url, setHeaders, request } = event;
	setHeaders(GALLERY_HEADERS);
	const key = keyOf(params.album);
	const access = await accessFor(event, key);
	if (access.status === 'limited') error(429, 'Too many requests. Please wait a few minutes.');
	if (access.status === 'missing') error(404, 'Gallery not found');
	// The photographer's own browser-tab icon, if they added one (the root layout then leaves
	// out the Delightbox icon).
	const galleryIcon = access.gallery.iconKey ? iconPath(access.gallery.iconKey) : null;
	if (access.status === 'locked')
		return {
			galleryIcon,
			locked: access.mode,
			studio: access.gallery.businessName,
			// Branding only: nothing about the album until it is unlocked.
			brand: {
				logo: logoView(access.gallery),
				colour: access.gallery.brandColour,
				onColour: textOn(access.gallery.brandColour ?? '#161616')
			},
			gallery: null,
			photos: null,
			favourites: null,
			phone: false
		};

	const gallery = await clientGallery(access.gallery, key);
	// A renamed album or studio: send old links to the current address.
	if (url.pathname !== gallery.path) redirect(308, gallery.path);

	// Lay photos out for a phone or a computer before the browser can measure (it re-lays them
	// out once it has), so phones do not first show a desktop grid.
	const ua = request.headers.get('user-agent') ?? '';
	const phone = request.headers.get('sec-ch-ua-mobile') === '?1' || /Mobi|Android|iPhone/.test(ua);
	return {
		galleryIcon,
		locked: null,
		studio: gallery.studio.name,
		brand: null,
		gallery,
		photos: await allClientPhotos(access.gallery),
		favourites: await favouritesFor(event, access.gallery, key, { email: access.email }),
		phone
	};
};

const field = (form: FormData, name: string) => {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
};

const minutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));

/** A failed attempt as the form's state. Successful unlocks reload the gallery. */
function answer(event: RequestEvent, outcome: UnlockOutcome, wrong: string, extra: object = {}) {
	if (outcome.ok) redirect(303, event.url.pathname);
	switch (outcome.error) {
		case 'missing':
			error(404, 'Gallery not found');
		// eslint-disable-next-line no-fallthrough -- error() throws
		case 'limited':
			return fail(429, {
				...extra,
				error: `Too many tries. Please wait ${minutes(outcome.retryAfterSeconds)} minutes and try again.`
			});
		case 'invalid_email':
			return fail(400, { ...extra, error: 'Please enter a valid email address.' });
		case 'wrong':
			return fail(400, { ...extra, error: wrong });
	}
}

export const actions: Actions = {
	unlock: async (event) => {
		const form = await event.request.formData();
		const key = keyOf(event.params.album);
		const input = form.has('pin')
			? { pin: field(form, 'pin') }
			: { password: field(form, 'password') };
		const wrong = 'pin' in input ? 'That PIN is not right.' : 'That password is not right.';
		return answer(event, await unlockWithSecret(event, key, input), wrong);
	},

	sendCode: async (event) => {
		const email = field(await event.request.formData(), 'email').trim();
		const outcome = await requestCode(event, keyOf(event.params.album), email);
		if (outcome.ok) return { sent: email };
		return answer(event, outcome, '', { email });
	},

	verifyCode: async (event) => {
		const form = await event.request.formData();
		const email = field(form, 'email').trim();
		const outcome = await verifyCode(event, keyOf(event.params.album), email, field(form, 'code'));
		return answer(event, outcome, 'That code is not right, or it has expired.', { sent: email });
	}
};
