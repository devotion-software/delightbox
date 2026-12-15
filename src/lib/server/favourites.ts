import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { apiError } from './auth/access.ts';
import {
	clientFavourites,
	ConflictError,
	InvalidInputError,
	NotFoundError,
	type ListOwner
} from './data/index.ts';
import type { Gallery } from './gallery-access.ts';
import { tooManyRequests } from './limits.ts';
import { checkLimit } from './rate-limit.ts';
import { newToken, sha256 } from './secrets.ts';

// A client's favourites (step 16). An invited client's list follows their confirmed email;
// anyone else's follows a random token in a cookie for that album, made when they first pick a
// photo (with a name, so the photographer knows whose list it is).

/** How long a favourites cookie lasts. Longer than a session: the list is worth keeping. */
const COOKIE_DAYS = 365;
const DAY = 24 * 60 * 60 * 1000;

/** One cookie per album, like the session cookie. */
export const favouritesCookie = (key: string) => `favourites_${key}`;

type Event = Pick<RequestEvent, 'cookies' | 'getClientAddress'>;
type Visitor = { email: string | null };

/** The visitor's list owner, if they have one yet. */
export function ownerOf(event: Pick<Event, 'cookies'>, key: string, visitor: Visitor) {
	if (visitor.email) return { email: visitor.email } satisfies ListOwner;
	const token = event.cookies.get(favouritesCookie(key));
	return token ? ({ tokenHash: sha256(token) } satisfies ListOwner) : null;
}

/** The visitor's favourites for the gallery page and API: off, or their list (maybe empty). */
export async function favouritesFor(
	event: Pick<Event, 'cookies'>,
	gallery: Gallery,
	key: string,
	visitor: Visitor
) {
	if (!gallery.favouritesEnabled) return null;
	const owner = ownerOf(event, key, visitor);
	const list = owner ? await clientFavourites.get(gallery, owner) : null;
	return {
		name: list?.name ?? null,
		photoIds: list?.photoIds ?? [],
		/** Whether picking a photo first needs a name (no email, no list yet). */
		needsName: !visitor.email && !list
	};
}

export const favouriteBody = z.object({ name: z.string().max(200).optional() }).strict();

/** Turns the data layer's refusals into API errors. */
async function answer(run: () => Promise<unknown>) {
	try {
		return await run();
	} catch (e) {
		if (e instanceof NotFoundError) return apiError(404, 'not_found');
		if (e instanceof ConflictError) return apiError(409, e.code);
		if (e instanceof InvalidInputError)
			return e.message === 'name_needed'
				? apiError(400, 'name_needed')
				: apiError(400, 'invalid_input', { issues: e.issues });
		throw e;
	}
}

async function changeAllowed(event: Event) {
	const outcome = await checkLimit('favouriteChange', { ip: event.getClientAddress() });
	return outcome.allowed ? null : tooManyRequests(outcome);
}

const off = () => apiError(403, 'favourites_off');

const reply = (list: { name: string | null; photoIds: string[] } | null) => ({
	favourites: { name: list?.name ?? null, photoIds: list?.photoIds ?? [] }
});

/** Adds a photo. A first pick without an email needs `name`, and starts the cookie. */
export async function addFavourite(
	event: Event,
	gallery: Gallery,
	key: string,
	visitor: Visitor,
	photoId: string,
	name: string | undefined
) {
	if (!gallery.favouritesEnabled) return off();
	const refused = await changeAllowed(event);
	if (refused) return refused;
	let owner: ListOwner | null = ownerOf(event, key, visitor);
	let token: string | null = null;
	// A cookie for a list that is gone (the photographer removed it) starts a new one too.
	const existing = owner ? await clientFavourites.get(gallery, owner) : null;
	if (!existing && !visitor.email) {
		if (name === undefined) return apiError(400, 'name_needed');
		const start = await checkLimit('favouriteListStart', { ip: event.getClientAddress() });
		if (!start.allowed) return tooManyRequests(start);
		token = newToken();
		owner = { tokenHash: sha256(token) };
	}
	return answer(async () => {
		const list = await clientFavourites.add(gallery, owner!, photoId, name);
		if (token)
			event.cookies.set(favouritesCookie(key), token, {
				path: '/',
				httpOnly: true,
				sameSite: 'lax',
				expires: new Date(Date.now() + COOKIE_DAYS * DAY)
			});
		return reply(list);
	});
}

export async function removeFavourite(
	event: Event,
	gallery: Gallery,
	key: string,
	visitor: Visitor,
	photoId: string
) {
	if (!gallery.favouritesEnabled) return off();
	const refused = await changeAllowed(event);
	if (refused) return refused;
	const owner = ownerOf(event, key, visitor);
	return reply(owner ? await clientFavourites.remove(gallery, owner, photoId) : null);
}

export async function renameFavourites(
	event: Event,
	gallery: Gallery,
	key: string,
	visitor: Visitor,
	name: string
) {
	if (!gallery.favouritesEnabled) return off();
	const refused = await changeAllowed(event);
	if (refused) return refused;
	const owner = ownerOf(event, key, visitor);
	if (!owner) return apiError(404, 'not_found');
	return answer(async () => reply(await clientFavourites.rename(gallery, owner, name)));
}
