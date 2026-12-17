// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Locals {
			/** Signed-in user (cookie or bearer token), set in hooks.server.ts. */
			user: { id: string; email: string } | null;
			/**
			 * The signed-in user's photographer. The only source of a photographer ID for
			 * forPhotographer(): never take one from the URL or request body.
			 */
			photographerId: string | null;
			/** A platform admin (ADMIN_EMAILS), set in hooks.server.ts: only shows the Admin link. */
			isAdmin: boolean;
		}
	}
}

export {};
