import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { ADMIN_EMAILS } from '$app/env/private';
import { normaliseEmail } from './limits.ts';

// Platform admins (step 24): signed-in users whose email is in ADMIN_EMAILS.

export const isAdmin = (email: string | null | undefined) =>
	!!email && ADMIN_EMAILS.includes(normaliseEmail(email));

/**
 * Every /admin load and action calls this, as well as hooks.server.ts checking the path:
 * someone else gets the same 404 as a page that does not exist. Returns the admin's email for
 * the record of what they did.
 */
export function requireAdmin(event: Pick<RequestEvent, 'locals' | 'url'>): string {
	const email = event.locals.user?.email;
	if (!email) redirect(303, `/signin?next=${encodeURIComponent(event.url.pathname)}`);
	if (!isAdmin(email)) error(404, 'Not found');
	return normaliseEmail(email);
}
