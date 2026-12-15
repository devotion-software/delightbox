import { error, redirect } from '@sveltejs/kit';
import { forPhotographer, NotFoundError } from '#lib/server/data/index.ts';
import { attempt, optionalDate, text } from '#lib/server/form.ts';
import { albumView, folderView } from '#lib/server/views.ts';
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
		const [albums, folders] = await Promise.all([data.albums.list(), data.folders.list(album.id)]);
		const withTotals = albums.find((a) => a.id === album.id) ?? album;
		return { album: albumView(withTotals), folders: folders.map(folderView) };
	});
};

/** The folder must belong to this album, not just to this photographer. */
async function folderIn(photographerId: string, albumId: string, folderId: string) {
	const folders = await forPhotographer(photographerId).folders.list(albumId);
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
		const pid = locals.photographerId!;
		const result = await orNotFound(async () => {
			const folderId = await folderIn(pid, params.id, text(form, 'id'));
			return attempt('renameFolder', () =>
				forPhotographer(pid).folders.rename(folderId, text(form, 'name'))
			);
		});
		if (!result.ok) return result.failure;
		return { form: 'folders', notice: 'Folder renamed.' };
	},

	deleteFolder: async ({ locals, params, request }) => {
		const form = await request.formData();
		const pid = locals.photographerId!;
		await orNotFound(async () => {
			const folderId = await folderIn(pid, params.id, text(form, 'id'));
			await forPhotographer(pid).folders.delete(folderId);
		});
		return { form: 'folders', notice: 'Folder deleted. Its photos are still in the album.' };
	},

	deleteAlbum: async ({ locals, params }) => {
		await orNotFound(() => forPhotographer(locals.photographerId!).albums.delete(params.id));
		redirect(303, '/dashboard');
	}
};
