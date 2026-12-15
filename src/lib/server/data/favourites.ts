import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireAlbum } from './albums.ts';
import { owned, type Context, type Executor } from './context.ts';
import { ConflictError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { album as albumTable, favourite, favouriteList, photo } from './schema.ts';

// Favourites (step 16). Clients have no account, so the client side is unscoped like
// client-access.ts: every call starts from an album the server found by the gallery key, and
// from the visitor's confirmed email or cookie token, never from IDs the client chose (photo
// IDs are checked to be in that album). The photographer's side is scoped as usual.

/** Lists per album, so a flood of made-up visitors cannot grow without end. */
export const MAX_LISTS_PER_ALBUM = 500;

export const favouriteName = z.string().trim().min(1).max(80);

/** Whose list: an invited client's confirmed email, or the hash of a cookie token. */
export type ListOwner = { email: string } | { tokenHash: string };

/** The album a client is in, as the server found it. */
export type FavouriteAlbum = { albumId: string; photographerId: string };

const ownerIs = (owner: ListOwner) =>
	'email' in owner
		? eq(favouriteList.email, owner.email)
		: eq(favouriteList.tokenHash, owner.tokenHash);

async function findList(exec: Executor, albumId: string, owner: ListOwner) {
	const [row] = await exec
		.select({ id: favouriteList.id, name: favouriteList.name, email: favouriteList.email })
		.from(favouriteList)
		.where(and(eq(favouriteList.albumId, albumId), ownerIs(owner)));
	return row ?? null;
}

async function photoIdsOf(exec: Executor, listId: string) {
	const rows = await exec
		.select({ photoId: favourite.photoId })
		.from(favourite)
		.innerJoin(photo, eq(photo.id, favourite.photoId))
		.where(and(eq(favourite.listId, listId), eq(photo.uploadStatus, 'ready')))
		.orderBy(asc(favourite.createdAt), asc(favourite.photoId));
	return rows.map((r) => r.photoId);
}

/** A list as its owner sees it. */
async function listView(exec: Executor, list: { id: string; name: string | null } | null) {
	if (!list) return null;
	return { name: list.name, photoIds: await photoIdsOf(exec, list.id) };
}

export function clientFavouriteFunctions(ctx: Context) {
	const { db } = ctx;

	return {
		/** This visitor's list in this album, or null if they have none yet. */
		async get(album: FavouriteAlbum, owner: ListOwner) {
			return listView(db, await findList(db, album.albumId, owner));
		},

		/**
		 * Adds a photo, starting the visitor's list if they have none. A list followed by a cookie
		 * needs a name (InvalidInputError 'name_needed' without one); an emailed one does not.
		 */
		async add(album: FavouriteAlbum, owner: ListOwner, photoId: string, name?: string) {
			return db.transaction(async (tx) => {
				const [found] = await tx
					.select({ id: photo.id })
					.from(photo)
					.where(
						and(
							eq(photo.id, photoId),
							eq(photo.albumId, album.albumId),
							eq(photo.photographerId, album.photographerId),
							eq(photo.uploadStatus, 'ready')
						)
					);
				if (!found) throw new NotFoundError('Photo');

				let list = await findList(tx, album.albumId, owner);
				if (!list) {
					const listName = 'email' in owner ? null : name;
					if (!('email' in owner) && listName === undefined)
						throw new InvalidInputError('name_needed');
					const clean = listName === null ? null : parseInput(favouriteName, listName);
					// Counted under the album's lock, so two new visitors cannot both pass the cap.
					await tx
						.select({ id: albumTable.id })
						.from(albumTable)
						.where(eq(albumTable.id, album.albumId))
						.for('update');
					const [{ n }] = await tx
						.select({ n: sql<number>`count(*)`.mapWith(Number) })
						.from(favouriteList)
						.where(eq(favouriteList.albumId, album.albumId));
					if (n >= MAX_LISTS_PER_ALBUM)
						throw new ConflictError('list_limit', 'This album has too many favourites lists');
					const id = (
						await tx
							.insert(favouriteList)
							.values({
								photographerId: album.photographerId,
								albumId: album.albumId,
								email: 'email' in owner ? owner.email : null,
								tokenHash: 'tokenHash' in owner ? owner.tokenHash : null,
								name: clean
							})
							.$returningId()
					)[0].id;
					list = { id, name: clean, email: 'email' in owner ? owner.email : null };
				}
				await tx
					.insert(favourite)
					.ignore()
					.values({ listId: list.id, photoId, photographerId: album.photographerId });
				await tx
					.update(favouriteList)
					.set({ updatedAt: ctx.now() })
					.where(eq(favouriteList.id, list.id));
				return listView(tx, list);
			});
		},

		/** Takes a photo off the visitor's list. The list itself stays, with its name. */
		async remove(album: FavouriteAlbum, owner: ListOwner, photoId: string) {
			const list = await findList(db, album.albumId, owner);
			if (!list) return null;
			await db
				.delete(favourite)
				.where(and(eq(favourite.listId, list.id), eq(favourite.photoId, photoId)));
			await db
				.update(favouriteList)
				.set({ updatedAt: ctx.now() })
				.where(eq(favouriteList.id, list.id));
			return listView(db, list);
		},

		/** Changes the name on a cookie-followed list. Emailed lists show the email instead. */
		async rename(album: FavouriteAlbum, owner: ListOwner, name: string) {
			const clean = parseInput(favouriteName, name);
			const list = await findList(db, album.albumId, owner);
			if (!list || list.email !== null) throw new NotFoundError('Favourites');
			await db.update(favouriteList).set({ name: clean }).where(eq(favouriteList.id, list.id));
			return listView(db, { ...list, name: clean });
		}
	};
}

export function favouriteFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/**
		 * Every list in the album with at least one photo, newest change first. Photo IDs are in
		 * the order the client picked them; only finished photos count.
		 */
		async list(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			const lists = await db
				.select({
					id: favouriteList.id,
					name: favouriteList.name,
					email: favouriteList.email,
					updatedAt: favouriteList.updatedAt
				})
				.from(favouriteList)
				.where(and(owned(favouriteList, photographerId), eq(favouriteList.albumId, albumId)))
				.orderBy(desc(favouriteList.updatedAt), asc(favouriteList.id));
			if (lists.length === 0) return [];
			const rows = await db
				.select({ listId: favourite.listId, photoId: favourite.photoId })
				.from(favourite)
				.innerJoin(photo, eq(photo.id, favourite.photoId))
				.where(
					and(
						owned(favourite, photographerId),
						inArray(
							favourite.listId,
							lists.map((l) => l.id)
						),
						eq(photo.uploadStatus, 'ready')
					)
				)
				.orderBy(asc(favourite.createdAt), asc(favourite.photoId));
			const byList = new Map<string, string[]>();
			for (const r of rows) byList.set(r.listId, [...(byList.get(r.listId) ?? []), r.photoId]);
			return lists
				.map((l) => ({ ...l, photoIds: byList.get(l.id) ?? [] }))
				.filter((l) => l.photoIds.length > 0);
		},

		/** Removes one client's list (a made-up name, or a list they no longer need). */
		async delete(albumId: string, listId: string) {
			await requireAlbum(db, photographerId, albumId);
			const [result] = await db
				.delete(favouriteList)
				.where(
					and(
						eq(favouriteList.id, listId),
						eq(favouriteList.albumId, albumId),
						owned(favouriteList, photographerId)
					)
				);
			if (result.affectedRows === 0) throw new NotFoundError('Favourites');
		}
	};
}
