import { and, asc, eq, isNull } from 'drizzle-orm';
import { owned, type Context } from './context.ts';
import {
	album,
	albumInvite,
	favourite,
	favouriteList,
	folder,
	galleryEmail,
	photo,
	usageSnapshot
} from './schema.ts';

/**
 * What the account export needs across every live album at once (owner, 22 Dec 2026), in a
 * stable order, so the same account always gives the same zip and a download can resume.
 * Albums in Recently deleted are left out. No secrets are read: PIN and password hashes and
 * favourites' cookie tokens stay behind. src/lib/server/account-export.ts builds the files.
 */
export function accountExport(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const live = and(owned(album, photographerId), isNull(album.deletedAt));

	return {
		async rows() {
			const [folders, photos, favourites, invites, emails, usage] = await Promise.all([
				db
					.select({ id: folder.id, albumId: folder.albumId, name: folder.name })
					.from(folder)
					.innerJoin(album, eq(album.id, folder.albumId))
					.where(and(owned(folder, photographerId), live))
					.orderBy(asc(folder.position), asc(folder.id)),
				db
					.select({
						id: photo.id,
						albumId: photo.albumId,
						folderId: photo.folderId,
						position: photo.position,
						filename: photo.filename,
						mimeType: photo.mimeType,
						width: photo.width,
						height: photo.height,
						originalBytes: photo.originalBytes,
						originalKey: photo.originalKey,
						crc32: photo.crc32,
						takenAt: photo.takenAt,
						createdAt: photo.createdAt,
						downloadable: photo.downloadable,
						printable: photo.printable,
						printKey: photo.printKey,
						printBytes: photo.printBytes
					})
					.from(photo)
					.innerJoin(album, eq(album.id, photo.albumId))
					.where(and(owned(photo, photographerId), eq(photo.uploadStatus, 'ready'), live))
					.orderBy(asc(photo.position), asc(photo.id)),
				db
					.select({
						albumId: favouriteList.albumId,
						listId: favouriteList.id,
						name: favouriteList.name,
						email: favouriteList.email,
						photoId: favourite.photoId,
						pickedAt: favourite.createdAt
					})
					.from(favourite)
					.innerJoin(favouriteList, eq(favouriteList.id, favourite.listId))
					.innerJoin(album, eq(album.id, favouriteList.albumId))
					.where(and(owned(favourite, photographerId), owned(favouriteList, photographerId), live))
					.orderBy(asc(favouriteList.id), asc(favourite.createdAt), asc(favourite.photoId)),
				db
					.select({ albumId: albumInvite.albumId, email: albumInvite.email })
					.from(albumInvite)
					.innerJoin(album, eq(album.id, albumInvite.albumId))
					.where(and(owned(albumInvite, photographerId), live))
					.orderBy(asc(albumInvite.email)),
				db
					.select({
						albumId: galleryEmail.albumId,
						email: galleryEmail.email,
						sentAt: galleryEmail.createdAt
					})
					.from(galleryEmail)
					.innerJoin(album, eq(album.id, galleryEmail.albumId))
					.where(and(owned(galleryEmail, photographerId), live))
					.orderBy(asc(galleryEmail.createdAt), asc(galleryEmail.id)),
				db
					.select({ day: usageSnapshot.day, bytes: usageSnapshot.bytes })
					.from(usageSnapshot)
					.where(owned(usageSnapshot, photographerId))
					.orderBy(asc(usageSnapshot.day))
			]);
			return { folders, photos, favourites, invites, emails, usage };
		}
	};
}
