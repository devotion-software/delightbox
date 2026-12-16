import { fail } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/admin.ts';
import { text } from '#lib/server/form.ts';
import { admin, InvalidInputError, NotFoundError } from '#lib/server/data/index.ts';
import type { Actions, PageServerLoad } from './$types';

/** Sign-up invite codes (step 24): sign-up stays invite-only through the beta. */
export const load: PageServerLoad = async (event) => {
	requireAdmin(event);
	return { invites: await admin.invites() };
};

export const actions: Actions = {
	create: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		try {
			const made = await admin.createInvite(by, {
				uses: Number(form.get('uses')),
				days: Number(form.get('days')),
				note: text(form, 'note')
			});
			// Shown once: only its hash is stored.
			return { created: { code: made.code, expiresAt: made.expiresAt } };
		} catch (e) {
			if (e instanceof InvalidInputError)
				return fail(400, {
					error: 'Uses: 1 to 1,000. Days: 1 to 365. Note: up to 200 characters.'
				});
			throw e;
		}
	},
	revoke: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		try {
			await admin.revokeInvite(by, text(form, 'id'));
			return { revoked: true };
		} catch (e) {
			if (e instanceof NotFoundError) return fail(409, { error: 'Already used up or revoked.' });
			throw e;
		}
	}
};
