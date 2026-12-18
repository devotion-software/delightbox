import { fail, redirect } from '@sveltejs/kit';
import { ConflictError, forPhotographer, InvalidInputError } from '#lib/server/data/index.ts';
import { poundsToPence } from '#lib/prices.ts';
import { text } from '#lib/server/form.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { selling } from '#lib/server/stripe.ts';
import type { Actions, PageServerLoad } from './$types';

// Account → Selling (step 26): how clients pay, and the photographer's own Stripe account.
// The same steps as /api/v1/me/selling.

export const load: PageServerLoad = async ({ locals, url }) => {
	const id = locals.photographerId!;
	const back = url.searchParams.get('stripe');
	// Stripe's link expired or was used: make a fresh one (Stripe's refresh_url).
	if (back === 'retry' && selling.connectAvailable) redirect(303, await selling.startConnect(id));
	// Back from Stripe: read the account now rather than wait for its events.
	if (back === 'back') await selling.refreshStatus(id).catch(() => {});
	return { selling: await selling.view(id), backFromStripe: back === 'back' };
};

export const actions: Actions = {
	save: async ({ locals, request }) => {
		const form = await request.formData();
		const photo = poundsToPence(text(form, 'defaultPhotoPrice'));
		const album = poundsToPence(text(form, 'defaultAlbumPrice'));
		if (photo === undefined || album === undefined)
			return fail(400, { form: 'save', error: 'Enter prices in pounds, such as 3 or 4.50' });
		try {
			await forPhotographer(locals.photographerId!).selling.update({
				onlinePayment: text(form, 'onlinePayment') === 'on',
				paymentInstructions: text(form, 'paymentInstructions'),
				defaultPhotoPricePence: photo,
				defaultAlbumPricePence: album
			});
		} catch (e) {
			if (e instanceof InvalidInputError)
				return fail(400, { form: 'save', error: e.issues[0]?.message ?? 'Check the form' });
			throw e;
		}
		return { saved: true };
	},
	enabled: async ({ locals, request }) => {
		const form = await request.formData();
		try {
			await forPhotographer(locals.photographerId!).selling.setEnabled(
				text(form, 'enabled') === 'on'
			);
		} catch (e) {
			if (e instanceof ConflictError) return fail(409, { form: 'enabled', error: e.message });
			throw e;
		}
		return { switched: true };
	},
	connect: async ({ locals }) => {
		const id = locals.photographerId!;
		const limit = await checkLimit('sellerConnect', { account: id });
		if (!limit.allowed)
			return fail(429, { form: 'connect', error: 'Too many tries. Please wait and try again.' });
		let url;
		try {
			url = await selling.startConnect(id);
		} catch (e) {
			if (e instanceof ConflictError) return fail(409, { form: 'connect', error: e.message });
			throw e;
		}
		redirect(303, url);
	},
	disconnect: async ({ locals }) => {
		await selling.disconnect(locals.photographerId!);
		return { disconnected: true };
	}
};
