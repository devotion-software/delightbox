import { error, fail, redirect } from '@sveltejs/kit';
import { describeRemoval, kindsFromForm } from '#lib/metadata/kinds.ts';
import {
	ConflictError,
	forPhotographer,
	InvalidInputError,
	NotFoundError,
	type PhotographerData
} from '#lib/server/data/index.ts';
import { attempt, optionalDate, text } from '#lib/server/form.ts';
import { favouriteLists } from '#lib/server/favourite-lists.ts';
import { galleryPath } from '#lib/server/gallery-access.ts';
import { sendDialogData } from '#lib/server/gallery-mail.ts';
import { ownerPhotos } from '#lib/server/served-photos.ts';
import { selling } from '#lib/server/stripe.ts';
import { deleteSoon } from '#lib/server/jobs/index.ts';
import { storage } from '#lib/server/storage/index.ts';
import { uploadService } from '#lib/server/uploads.ts';
import { albumView, folderView, pendingUploadView } from '#lib/server/views.ts';
import { watermarkProgress } from '#lib/server/watermarks.ts';
import type { Actions, PageServerLoad } from './$types';

/** Missing, deleted, or another photographer's: all the same 404. */
async function orNotFound<T>(run: () => Promise<T>) {
	try {
		return await run();
	} catch (e) {
		if (e instanceof NotFoundError) error(404, 'Album not found');
		throw e;
	}
}

export const load: PageServerLoad = async ({ locals, params }) => {
	const data = forPhotographer(locals.photographerId!);
	return orNotFound(async () => {
		const album = await data.albums.get(params.id);
		const [
			me,
			albums,
			folders,
			photos,
			pending,
			sending,
			favourites,
			watermarks,
			watermarking,
			categories,
			albumCategories
		] = await Promise.all([
			data.photographer.get(),
			data.albums.list(),
			data.folders.list(album.id),
			ownerPhotos(data, album.id),
			data.uploads.listPending(album.id),
			sendDialogData(data, album.id),
			favouriteLists(data, album.id),
			data.watermarks.list(),
			watermarkProgress(data, album),
			data.categories.list(),
			data.categories.forAlbum(album.id)
		]);
		const withTotals = albums.find((a) => a.id === album.id) ?? album;
		return {
			album: albumView(withTotals),
			folders: folders.map(folderView),
			photos: photos.photos,
			pendingUploads: pending.map(pendingUploadView),
			sending,
			favourites,
			watermarks: watermarks.map((w) => ({ id: w.id, name: w.name })),
			watermarking,
			// Only once published: until then the address opens nothing.
			galleryPath:
				album.status === 'published' ? galleryPath(me.slug, album.slug, album.urlKey) : null,
			// Album categories (18 Dec 2026): all of the photographer's, and this album's.
			categories: categories.map((c) => ({ id: c.id, name: c.name })),
			albumCategories,
			// The portfolio (18 Dec 2026): whether this album is on it, and whether it is on.
			portfolio: {
				listed: album.portfolioPosition !== null,
				enabled: me.portfolioEnabled,
				inviteOnly: album.accessMode === 'invite_emails' || album.accessMode === 'invite_link'
			},
			// Off: no selling controls on this page (owner, 18 Dec 2026).
			sellingEnabled: me.sellingEnabled,
			// Paid downloads (step 27): what stops clients buying, if anything.
			sellingBlock:
				album.downloadMode === 'paid' ? (await selling.view(locals.photographerId!)).block : null,
			// Orders from this album (step 29), newest first.
			orders: (await data.orders.list(album.id)).map((o) => ({
				id: o.id,
				number: o.number,
				buyer: o.buyerName,
				status: o.status,
				totalPence: o.totalPence,
				/** Prints still to post (step 35): their originals are kept until then. */
				printsToPost: o.printCopies > 0 && (o.status === 'paid' || o.status === 'in_progress')
			}))
		};
	});
};

/** The folder must belong to this album, not just to this photographer. */
async function folderIn(data: PhotographerData, albumId: string, folderId: string) {
	const folders = await data.folders.list(albumId);
	if (!folders.some((f) => f.id === folderId)) throw new NotFoundError('Folder');
	return folderId;
}

export const actions: Actions = {
	details: async ({ locals, params, request }) => {
		const form = await request.formData();
		const result = await orNotFound(() =>
			attempt('details', () =>
				forPhotographer(locals.photographerId!).albums.update(params.id, {
					title: text(form, 'title'),
					shootDate: optionalDate(form, 'shootDate')
				})
			)
		);
		if (!result.ok) return result.failure;
		return { form: 'details', notice: 'Saved.' };
	},

	/** Exactly the categories ticked (18 Dec 2026). */
	categories: async ({ locals, params, request }) => {
		const ids = (await request.formData()).getAll('categoryId').map(String);
		await orNotFound(() =>
			forPhotographer(locals.photographerId!).categories.setForAlbum(params.id, ids)
		);
		return { form: 'categories', notice: 'Saved.' };
	},

	/** A new category, with this album in it. */
	addCategory: async ({ locals, params, request }) => {
		const form = await request.formData();
		const data = forPhotographer(locals.photographerId!);
		try {
			const created = await data.categories.create(text(form, 'name'));
			const current = await orNotFound(() => data.categories.forAlbum(params.id));
			await data.categories.setForAlbum(params.id, [...current, created.id]);
			return { form: 'categories', notice: `Added to ${created.name}.` };
		} catch (e) {
			if (e instanceof InvalidInputError || e instanceof ConflictError)
				return fail(e instanceof ConflictError ? 409 : 400, {
					form: 'categories',
					fields: {
						name:
							e instanceof InvalidInputError
								? (e.issues[0]?.message ?? 'Name the category')
								: e.message
					}
				});
			throw e;
		}
	},

	addFolder: async ({ locals, params, request }) => {
		const form = await request.formData();
		const result = await orNotFound(() =>
			attempt('addFolder', () =>
				forPhotographer(locals.photographerId!).folders.create(params.id, text(form, 'name'))
			)
		);
		if (!result.ok) return result.failure;
		return { form: 'folders', notice: `Added ${result.value.name}.` };
	},

	renameFolder: async ({ locals, params, request }) => {
		const form = await request.formData();
		const data = forPhotographer(locals.photographerId!);
		const result = await orNotFound(async () => {
			const folderId = await folderIn(data, params.id, text(form, 'id'));
			return attempt('renameFolder', () => data.folders.rename(folderId, text(form, 'name')));
		});
		if (!result.ok) return result.failure;
		return { form: 'folders', notice: 'Folder renamed.' };
	},

	deleteFolder: async ({ locals, params, request }) => {
		const form = await request.formData();
		const data = forPhotographer(locals.photographerId!);
		await orNotFound(async () => {
			const folderId = await folderIn(data, params.id, text(form, 'id'));
			await data.folders.delete(folderId);
		});
		return { form: 'folders', notice: 'Folder deleted. Its photos are still in the album.' };
	},

	deletePhotos: async ({ locals, params, request }) => {
		const form = await request.formData();
		const ids = form.getAll('photoId').filter((v): v is string => typeof v === 'string');
		const service = uploadService(forPhotographer(locals.photographerId!), storage, deleteSoon);
		await orNotFound(() => service.deletePhotos(params.id, ids));
		return {
			form: 'photos',
			notice: ids.length === 1 ? 'Photo deleted.' : `${ids.length} photos deleted.`
		};
	},

	setCover: async ({ locals, params, request }) => {
		const form = await request.formData();
		await orNotFound(() =>
			forPhotographer(locals.photographerId!).albums.setCover(params.id, {
				photoId: text(form, 'photoId')
			})
		);
		return { form: 'photos', notice: 'Cover changed.' };
	},

	metadata: async ({ locals, params, request }) => {
		const kinds = kindsFromForm(await request.formData());
		if (!kinds) return fail(400, { form: 'metadata', error: 'Choose what to remove.' });
		await orNotFound(() =>
			forPhotographer(locals.photographerId!).albums.update(params.id, { metadataRemove: kinds })
		);
		return {
			form: 'metadata',
			notice: `Files you upload from now on: ${describeRemoval(kinds)}.`
		};
	},

	/** None, or one of the photographer's watermarks (step 19). */
	watermark: async ({ locals, params, request }) => {
		const form = await request.formData();
		const watermarkId = text(form, 'watermarkId') || null;
		await orNotFound(() =>
			forPhotographer(locals.photographerId!).albums.update(params.id, { watermarkId })
		);
		return {
			form: 'watermark',
			notice: watermarkId
				? 'Saved. Clients see a placeholder for each photo until its watermarked copy is made.'
				: 'Saved. Clients see your photos without a watermark.'
		};
	},

	/** Cancels every unfinished upload from an earlier visit. */
	cancelPending: async ({ locals, params }) => {
		const data = forPhotographer(locals.photographerId!);
		const service = uploadService(data, storage, deleteSoon);
		await orNotFound(async () => {
			for (const { photo } of await data.uploads.listPending(params.id)) {
				await service.cancel(photo.id);
			}
		});
		return { form: 'photos', notice: 'Unfinished uploads cancelled.' };
	},

	unpublish: async ({ locals, params }) => {
		await orNotFound(() =>
			forPhotographer(locals.photographerId!).albums.setStatus(params.id, 'draft')
		);
		return { form: 'sharing', notice: 'Unpublished. The gallery address now opens nothing.' };
	},

	deleteAlbum: async ({ locals, params }) => {
		await orNotFound(() => forPhotographer(locals.photographerId!).albums.delete(params.id));
		redirect(303, '/dashboard');
	}
};
