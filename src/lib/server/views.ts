import { RESTORE_WINDOW_DAYS } from './data/context.ts';
import type { PhotographerData } from './data/layer.ts';

// What the API and pages may show of an album or folder. Picked field by field, so secrets
// added to the table (PIN and password hashes, invite tokens) can never leak by accident.

type AlbumRow = Awaited<ReturnType<PhotographerData['albums']['get']>>;
type FolderRow = Awaited<ReturnType<PhotographerData['folders']['list']>>[number];

const DAY = 86_400_000;

export function albumView(a: AlbumRow & { photoCount?: number; totalBytes?: number }) {
	return {
		id: a.id,
		title: a.title,
		slug: a.slug,
		status: a.status,
		shootDate: a.shootDate,
		coverPhotoId: a.coverPhotoId,
		keepLocation: a.keepLocation,
		photoCount: a.photoCount ?? 0,
		totalBytes: a.totalBytes ?? 0,
		createdAt: a.createdAt,
		updatedAt: a.updatedAt
	};
}

export function deletedAlbumView(a: AlbumRow) {
	return {
		id: a.id,
		title: a.title,
		deletedAt: a.deletedAt!,
		restoreUntil: new Date(a.deletedAt!.getTime() + RESTORE_WINDOW_DAYS * DAY)
	};
}

export function folderView(
	f: FolderRow | (Omit<FolderRow, 'photoCount'> & { photoCount?: number })
) {
	return { id: f.id, name: f.name, position: f.position, photoCount: f.photoCount ?? 0 };
}

export type AlbumView = ReturnType<typeof albumView>;
export type DeletedAlbumView = ReturnType<typeof deletedAlbumView>;
export type FolderView = ReturnType<typeof folderView>;

type PhotoRow = Awaited<ReturnType<PhotographerData['photos']['list']>>[number];

/** A photo for its owner, with viewing links that expire (CLAUDE.md rule 2). */
export function photoView(p: PhotoRow, links: { thumbUrl: string; previewUrl: string }) {
	return {
		id: p.id,
		folderId: p.folderId,
		position: p.position,
		filename: p.filename,
		width: p.width,
		height: p.height,
		originalBytes: p.originalBytes,
		takenAt: p.takenAt,
		createdAt: p.createdAt,
		...links
	};
}

type PendingRow = Awaited<ReturnType<PhotographerData['uploads']['listPending']>>[number];

export function pendingUploadView({ photo, upload }: PendingRow) {
	return {
		photoId: photo.id,
		filename: photo.filename,
		originalBytes: photo.originalBytes,
		fingerprint: upload.fingerprint,
		folderId: photo.folderId,
		startedAt: upload.createdAt
	};
}
