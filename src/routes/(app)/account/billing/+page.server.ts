import { redirect } from '@sveltejs/kit';
import { forPhotographer } from '#lib/server/data/index.ts';
import { billingView } from '#lib/server/billing.ts';
import { stripeBilling } from '#lib/server/stripe.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const photographerId = locals.photographerId!;
	// Back from Stripe Checkout: save the card now rather than wait for the webhook.
	const session = url.searchParams.get('card_session');
	if (session && stripeBilling.enabled) {
		const saved = await stripeBilling.finishCardSetup(photographerId, session).catch(() => false);
		redirect(303, saved ? '/account/billing?card=saved' : '/account/billing');
	}
	return {
		billing: await billingView(forPhotographer(locals.photographerId!), {
			cardRequired: stripeBilling.enabled
		}),
		paymentsOn: stripeBilling.enabled,
		cardSaved: url.searchParams.get('card') === 'saved'
	};
};
