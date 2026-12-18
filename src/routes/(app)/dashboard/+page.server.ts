import { error, fail, redirect } from '@sveltejs/kit';
import {
	ConflictError,
	forPhotographer,
	InvalidInputError,
	NotFoundError
} from '#lib/server/data/index.ts';
import { attempt, optionalDate, text } from '#lib/server/form.ts';
import { coverThumbs } from '#lib/server/served-photos.ts';
import { albumView, deletedAlbumView } from '#lib/server/views.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const data = forPhotographer(locals.photographerId!);
	const [albums, deleted, presets, categories, byAlbum] = await Promise.all([
		data.albums.list(),
		data.albums.listDeleted(),
		data.presets.list(),
		data.categories.list(),
		data.categories.byAlbum()
	]);
	const covers = await coverThumbs(
		data,
		albums.flatMap((a) => (a.coverPhotoId ? [a.coverPhotoId] : []))
	);
	return {
		albums: albums.map((a) => ({
			...albumView(a),
			coverUrl: a.coverPhotoId ? (covers.get(a.coverPhotoId) ?? null) : null,
			categoryIds: byAlbum.get(a.id) ?? []
		})),
		// Album categories (owner, 18 Dec 2026): filter buttons above the albums.
		categories: categories.map((c) => ({ id: c.id, name: c.name, albumCount: c.albumCount })),
		deleted: deleted.map(deletedAlbumView),
		presets: presets.map((p) => ({ id: p.id, name: p.name }))
	};
};

/** A change in the categories dialog: its message, or why it was refused. */
async function categoryChange(run: () => Promise<unknown>) {
	try {
		await run();
		return { form: 'categories', ok: true };
	} catch (e) {
		if (e instanceof NotFoundError) error(404, 'That category no longer exists.');
		if (e instanceof InvalidInputError)
			return fail(400, { form: 'categories', message: e.issues[0]?.message ?? 'Check the name' });
		if (e instanceof ConflictError) return fail(409, { form: 'categories', message: e.message });
		throw e;
	}
}

const STARTING_POINTS = ['editorial', 'studio', 'cinematic'] as const;

export const actions: Actions = {
	create: async ({ locals, request }) => {
		const form = await request.formData();
		const point = text(form, 'startingPoint');
		const result = await attempt('create', () =>
			forPhotographer(locals.photographerId!).albums.create({
				title: text(form, 'title'),
				shootDate: optionalDate(form, 'shootDate'),
				// "preset:{id}" starts from a saved preset (checked as theirs by the data layer).
				...(point.startsWith('preset:')
					? { presetId: point.slice('preset:'.length) }
					: { startingPoint: STARTING_POINTS.find((p) => p === point) ?? 'editorial' })
			})
		);
		if (!result.ok) return result.failure;
		redirect(303, `/albums/${result.value.id}`);
	},

	renameCategory: async ({ locals, request }) => {
		const form = await request.formData();
		return categoryChange(() =>
			forPhotographer(locals.photographerId!).categories.rename(
				text(form, 'id'),
				text(form, 'name')
			)
		);
	},

	deleteCategory: async ({ locals, request }) => {
		const form = await request.formData();
		return categoryChange(() =>
			forPhotographer(locals.photographerId!).categories.delete(text(form, 'id'))
		);
	},

	addCategory: async ({ locals, request }) => {
		const form = await request.formData();
		return categoryChange(() =>
			forPhotographer(locals.photographerId!).categories.create(text(form, 'name'))
		);
	},

	restore: async ({ locals, request }) => {
		const form = await request.formData();
		try {
			await forPhotographer(locals.photographerId!).albums.restore(text(form, 'id'));
		} catch (e) {
			if (e instanceof NotFoundError) error(404, 'That album can no longer be restored.');
			throw e;
		}
		return { restored: true };
	}
};
