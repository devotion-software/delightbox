import { error, redirect } from '@sveltejs/kit';
import { forPhotographer, NotFoundError } from '#lib/server/data/index.ts';
import { attempt, optionalDate, text } from '#lib/server/form.ts';
import { billingView } from '#lib/server/billing.ts';
import { coverThumbs } from '#lib/server/served-photos.ts';
import { albumView, deletedAlbumView } from '#lib/server/views.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const data = forPhotographer(locals.photographerId!);
	const [albums, deleted, billing, presets, ordersWaiting] = await Promise.all([
		data.albums.list(),
		data.albums.listDeleted(),
		billingView(data, { history: false }),
		data.presets.list(),
		data.orders.waitingCount()
	]);
	const covers = await coverThumbs(
		data,
		albums.flatMap((a) => (a.coverPhotoId ? [a.coverPhotoId] : []))
	);
	return {
		albums: albums.map((a) => ({
			...albumView(a),
			coverUrl: a.coverPhotoId ? (covers.get(a.coverPhotoId) ?? null) : null
		})),
		deleted: deleted.map(deletedAlbumView),
		presets: presets.map((p) => ({ id: p.id, name: p.name })),
		storedBytes: billing.current.storedBytes,
		estimatePence: billing.current.estimatePence,
		ordersWaiting
	};
};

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
