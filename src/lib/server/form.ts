import { fail } from '@sveltejs/kit';
import { InvalidInputError } from './data/index.ts';

// Helpers for SvelteKit form actions on admin pages.

export const text = (form: FormData, name: string) => {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
};

/** Empty date fields mean "no date". */
export const optionalDate = (form: FormData, name: string) => text(form, name).trim() || null;

/**
 * Runs a data-layer call; bad input becomes a 400 with a message per field, for the form to
 * show next to its fields. `form` names which form on the page the errors belong to.
 */
export async function attempt<T>(formName: string, run: () => Promise<T>) {
	try {
		return { ok: true as const, value: await run() };
	} catch (error) {
		if (!(error instanceof InvalidInputError)) throw error;
		const fields: Record<string, string> = {};
		for (const issue of error.issues) {
			const key = String(issue.path[0] ?? '_');
			fields[key] ??= fieldMessage(key, issue.message);
		}
		return { ok: false as const, failure: fail(400, { form: formName, fields }) };
	}
}

function fieldMessage(field: string, raw: string) {
	switch (field) {
		case 'title':
			return 'Enter a title of up to 200 characters.';
		case 'shootDate':
			return 'Enter a real date, or leave it empty.';
		case '_':
			return 'Enter a name of up to 120 characters.';
		default:
			return raw;
	}
}
