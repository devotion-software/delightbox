import { error, fail, redirect } from '@sveltejs/kit';
import { accountDeletion } from '#lib/server/accounts.ts';
import { requireAdmin } from '#lib/server/admin.ts';
import { text } from '#lib/server/form.ts';
import { billingView } from '#lib/server/billing.ts';
import {
	admin,
	forPhotographer,
	InvalidInputError,
	NotFoundError
} from '#lib/server/data/index.ts';
import type { Actions, PageServerLoad } from './$types';

/** One account: albums (titles and sizes, never photos), bills, and what admins did. */
export const load: PageServerLoad = async (event) => {
	requireAdmin(event);
	const id = event.params.id;
	const account = await admin.account(id).catch((e: unknown) => {
		if (e instanceof NotFoundError) error(404, 'No such account');
		throw e;
	});
	// The admin reads this account's billing on purpose (step 24).
	const billing = await billingView(forPhotographer(account.id), { history: false });
	const invoices = await forPhotographer(account.id).billing.invoices();
	return {
		account,
		estimatePence: billing.current.estimatePence,
		capPence: billing.capPence,
		card: billing.card,
		invoices
	};
};

/** Runs an admin change; a missing target or a bad reason goes back to the form. */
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
	suspend: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		return run('suspend', () => admin.suspend(by, event.params.id, text(form, 'reason')));
	},
	unsuspend: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		return run('suspend', () => admin.unsuspend(by, event.params.id, text(form, 'reason')));
	},
	takeDown: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		const albumId = text(form, 'albumId');
		await requireAlbumOf(event.params.id, albumId);
		return run(`album-${albumId}`, () => admin.takeDown(by, albumId, text(form, 'reason')));
	},
	/**
	 * Deletes the account for good (step 25), after the admin types its business name. Final
	 * bills are sent first, but an unpaid one does not stop an admin.
	 */
	deleteAccount: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		const id = event.params.id;
		const { businessName } = await admin.account(id).catch((e: unknown) => {
			if (e instanceof NotFoundError) error(404, 'No such account');
			throw e;
		});
		if (text(form, 'confirm').trim() !== businessName)
			return fail(400, { form: 'delete', error: `Type “${businessName}” to confirm.` });
		const result = await run('delete', () =>
			admin.deleteAccount(by, id, text(form, 'reason'), () => accountDeletion.byAdmin(id))
		);
		if ('done' in result) redirect(303, '/admin?show=all&deleted');
		return result;
	},
	restoreAlbum: async (event) => {
		const by = requireAdmin(event);
		const form = await event.request.formData();
		const albumId = text(form, 'albumId');
		await requireAlbumOf(event.params.id, albumId);
		return run(`album-${albumId}`, () => admin.restoreAlbum(by, albumId, text(form, 'reason')));
	}
};

/** The album must belong to the account on this page. */
async function requireAlbumOf(photographerId: string, albumId: string) {
	const account = await admin.account(photographerId).catch(() => null);
	if (!account?.albums.some((a) => a.id === albumId)) error(404, 'No such album');
}
