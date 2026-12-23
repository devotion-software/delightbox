import { fail } from '@sveltejs/kit';
import { newApiKey } from '#lib/server/api-keys.ts';
import {
	ConflictError,
	forPhotographer,
	InvalidInputError,
	NotFoundError
} from '#lib/server/data/index.ts';
import { text } from '#lib/server/form.ts';
import type { Actions, PageServerLoad } from './$types';

// Account → API keys (22 Dec 2026). The same steps as /api/v1/me/api-keys.

export const load: PageServerLoad = async ({ locals, url }) => ({
	keys: await forPhotographer(locals.photographerId!).apiKeys.list(),
	origin: url.origin
});

export const actions: Actions = {
	create: async ({ locals, request }) => {
		const name = text(await request.formData(), 'name');
		const { token, ...stored } = newApiKey();
		try {
			await forPhotographer(locals.photographerId!).apiKeys.create({ name, ...stored });
		} catch (error) {
			if (error instanceof InvalidInputError)
				return fail(400, { error: error.issues[0]?.message ?? 'Name the key', name });
			if (error instanceof ConflictError) return fail(409, { error: error.message, name });
			throw error;
		}
		return { token };
	},

	delete: async ({ locals, request }) => {
		const id = text(await request.formData(), 'id');
		try {
			await forPhotographer(locals.photographerId!).apiKeys.delete(id);
		} catch (error) {
			// Already deleted in another tab.
			if (!(error instanceof NotFoundError)) throw error;
		}
		return { deleted: true };
	}
};
