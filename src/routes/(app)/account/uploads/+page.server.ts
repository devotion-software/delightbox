import { fail } from '@sveltejs/kit';
import { describeRemoval, kindsFromForm } from '#lib/metadata/kinds.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import type { Actions, PageServerLoad } from './$types';

// Account → Uploads: the metadata new albums remove (17 Dec 2026). The same steps as
// /api/v1/me/uploads.

export const load: PageServerLoad = async ({ locals }) => ({
	metadataRemove: await forPhotographer(locals.photographerId!).photographer.metadataDefault()
});

export const actions: Actions = {
	default: async ({ locals, request }) => {
		const kinds = kindsFromForm(await request.formData());
		if (!kinds) return fail(400, { error: 'Choose what to remove.' });
		await forPhotographer(locals.photographerId!).photographer.setMetadataDefault(kinds);
		return {
			notice: `New albums: ${describeRemoval(kinds)}. Existing albums keep their own setting.`
		};
	}
};
