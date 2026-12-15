import type { PhotographerData } from './data/index.ts';
import type { Storage } from './storage/create.ts';
import { viewLinkWindow } from './storage/create.ts';

// The only code that issues links to photos (CLAUDE.md rule 2). Callers do the access check
// first: for the owner, the album lookup in photos.list, which fails for anyone else; for a
// client, galleryAccess() in gallery-access.ts.

/**
 * Who the links are for. Viewing links never point at originals; originals go out only
 * through `download`, after the caller's download check (downloads.ts).
 */
export type Viewer = { kind: 'owner' } | { kind: 'client' };

type PhotoRow = Awaited<ReturnType<PhotographerData['photos']['list']>>[number];
type FileKeys = Pick<PhotoRow, 'thumbKey' | 'previewKey'>;

/**
 * Which stored copies a viewer may load. Rule 3: when watermarks arrive (Phase 2), a client of
 * a watermarked album gets the watermarked copies here, and nowhere else changes.
 */
export function copiesFor(viewer: Viewer, p: FileKeys) {
	switch (viewer.kind) {
		case 'owner':
		case 'client':
			return { thumb: p.thumbKey, preview: p.previewKey };
	}
}

export function createPhotoLinks(
	storage: Pick<Storage, 'viewLink' | 'downloadLink'>,
	now = () => new Date()
) {
	/** Thumbnail and preview links for each photo, all expiring at `expiresAt`. */
	async function links<P extends FileKeys>(viewer: Viewer, photos: P[]) {
		const at = now();
		const { expiresAt } = viewLinkWindow(at);
		const withLinks = await Promise.all(
			photos.map(async (p) => {
				const copies = copiesFor(viewer, p);
				return {
					photo: p,
					thumbUrl: await storage.viewLink(copies.thumb, at),
					previewUrl: await storage.viewLink(copies.preview, at)
				};
			})
		);
		return { photos: withLinks, expiresAt };
	}

	/** One thumbnail link per photo ID (dashboard covers). */
	async function thumbs(viewer: Viewer, rows: { id: string; thumbKey: string }[]) {
		const at = now();
		const entries = await Promise.all(
			rows.map(
				async (r) =>
					[
						r.id,
						await storage.viewLink(copiesFor(viewer, { ...r, previewKey: '' }).thumb, at)
					] as const
			)
		);
		return new Map(entries);
	}

	/**
	 * A link that downloads the original under its own file name. Only for a viewer who has
	 * passed the gallery's access check and its download check (downloads.ts). Rule 3: an album
	 * with a watermark gives the clean original here only when downloads are free (owner,
	 * Phase 2 answers).
	 */
	function download(p: Pick<PhotoRow, 'originalKey' | 'filename'>, disposition: string) {
		return storage.downloadLink(p.originalKey, disposition);
	}

	return { links, thumbs, download };
}

/**
 * Album order as clients see it: photos without a folder first, then each folder in turn,
 * each group by position.
 */
export function inAlbumOrder<P extends { folderId: string | null; position: number; id: string }>(
	photos: P[],
	folderIds: string[]
) {
	const rank = new Map(folderIds.map((id, i) => [id, i + 1]));
	return [...photos].sort(
		(a, b) =>
			(a.folderId ? (rank.get(a.folderId) ?? Infinity) : 0) -
				(b.folderId ? (rank.get(b.folderId) ?? Infinity) : 0) ||
			a.position - b.position ||
			a.id.localeCompare(b.id)
	);
}
