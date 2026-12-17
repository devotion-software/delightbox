import { error, fail } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/admin.ts';
import { text } from '#lib/server/form.ts';
import {
	admin,
	forPhotographer,
	InvalidInputError,
	NotFoundError
} from '#lib/server/data/index.ts';
import { ownerPhotos } from '#lib/server/served-photos.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * One report. The album's photos are shown only while the report is open, only when asked
 * (?photos=1), and each look is recorded (owner, step 24).
 */
export const load: PageServerLoad = async (event) => {
	const by = requireAdmin(event);
	const found = await admin.report(event.params.id).catch((e: unknown) => {
		if (e instanceof NotFoundError) error(404, 'No such report');
		throw e;
	});
	const albumExists = found.albumTitle !== null && found.albumDeletedAt === null;
	let photos: { id: string; filename: string; thumbUrl: string | null }[] | null = null;
	if (
		event.url.searchParams.get('photos') === '1' &&
		found.report.status === 'open' &&
		albumExists
	) {
		const { photographerId, albumId } = await admin.openReportedAlbum(by, found.report.id);
		const served = await ownerPhotos(forPhotographer(photographerId), albumId);
		photos = served.photos.map((p) => ({ id: p.id, filename: p.filename, thumbUrl: p.thumbUrl }));
	}
	return { ...found, albumExists, photos };
};

async function run(form: string, change: () => Promise<unknown>) {
	try {
		await change();
		return { done: form };
	} catch (e) {
		if (e instanceof InvalidInputError)
			return fail(400, { form, error: e.issues[0]?.message ?? 'Check the form' });
		if (e instanceof NotFoundError)
			return fail(409, { form, error: 'Already changed. Reload to see the latest.' });
		throw e;
	}
}

export const actions: Actions = {
	takeDown: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		const { report } = await admin.report(event.params.id);
		return run('takeDown', () =>
			admin.takeDown(by, report.albumId, text(form, 'reason'), report.id)
		);
	},
	resolve: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		return run('resolve', () => admin.resolveReport(by, event.params.id, text(form, 'reason')));
	}
};
