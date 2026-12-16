import { error, fail } from '@sveltejs/kit';
import { reportGallery } from '#lib/server/content-reports.ts';
import { text } from '#lib/server/form.ts';
import { findGalleryByKey, InvalidInputError } from '#lib/server/data/index.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import type { Actions, PageServerLoad } from './$types';

// Reporting a gallery (step 24). Anyone with its address may report it, locked or not: the
// form shows only the studio name, never anything inside a protected album.

async function galleryFor(event: { params: { key: string }; getClientAddress: () => string }) {
	const ip = event.getClientAddress();
	const browsing = await checkLimit('galleryView', { ip });
	if (!browsing.allowed) error(429, 'Too many requests. Please wait a few minutes.');
	const gallery = await findGalleryByKey(event.params.key);
	if (!gallery) {
		const guess = await checkLimit('galleryKeyGuess', { ip });
		if (!guess.allowed) error(429, 'Too many requests. Please wait a few minutes.');
		error(404, 'Gallery not found');
	}
	return gallery;
}

export const load: PageServerLoad = async (event) => {
	event.setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
	const gallery = await galleryFor(event);
	return { studio: gallery.businessName };
};

export const actions: Actions = {
	default: async (event) => {
		const gallery = await galleryFor(event);
		const form = await event.request.formData();
		const values = {
			category: text(form, 'category'),
			details: text(form, 'details'),
			reporterEmail: text(form, 'email').trim()
		};
		const limit = await checkLimit('contentReport', { ip: event.getClientAddress() });
		if (!limit.allowed)
			return fail(429, { values, error: 'Too many reports from here. Please try again later.' });
		try {
			await reportGallery(gallery, values);
		} catch (e) {
			if (e instanceof InvalidInputError) {
				const fields: Record<string, string> = {};
				for (const i of e.issues) fields[String(i.path[0])] ??= i.message;
				return fail(400, { values, fields });
			}
			throw e;
		}
		return { sent: true };
	}
};
