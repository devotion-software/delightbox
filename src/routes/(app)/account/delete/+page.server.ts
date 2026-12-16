import { fail, redirect } from '@sveltejs/kit';
import { accountDeletion } from '#lib/server/accounts.ts';
import { ConflictError, InvalidInputError } from '#lib/server/data/index.ts';
import { text } from '#lib/server/form.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import type { Actions, PageServerLoad } from './$types';

// Deleting the account (step 25), confirmed with an emailed code. The same steps as
// POST /api/v1/me/deletion and DELETE /api/v1/me.

export const load: PageServerLoad = async ({ locals }) => ({
	deletion: await accountDeletion.preview(locals.photographerId!)
});

const wait = (seconds: number) =>
	`Please wait ${seconds < 120 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`} and try again.`;

export const actions: Actions = {
	sendCode: async ({ locals }) => {
		const id = locals.photographerId!;
		const limit = await checkLimit('deletionCodeRequest', { account: id, accountMinute: id });
		if (!limit.allowed) return fail(429, { error: wait(limit.retryAfterSeconds) });
		try {
			await accountDeletion.requestCode(id);
		} catch (e) {
			if (e instanceof ConflictError) return fail(409, { error: e.message });
			throw e;
		}
		return { codeSent: true };
	},
	confirm: async ({ locals, request }) => {
		const id = locals.photographerId!;
		const form = await request.formData();
		const limit = await checkLimit('deletionCodeGuess', { account: id });
		if (!limit.allowed) return fail(429, { codeSent: true, error: wait(limit.retryAfterSeconds) });
		try {
			await accountDeletion.confirm(id, text(form, 'code'));
		} catch (e) {
			if (e instanceof InvalidInputError)
				return fail(400, { codeSent: true, codeError: e.issues[0]?.message ?? 'Check the code' });
			if (e instanceof ConflictError) return fail(409, { codeSent: true, error: e.message });
			throw e;
		}
		redirect(303, '/signin?deleted');
	}
};
