import type { PhotographerData } from './data/index.ts';
import type { Storage } from './storage/create.ts';
import { viewLinkWindow } from './storage/create.ts';

// The only code that issues links to photos (CLAUDE.md rule 2). Callers do the access check
// first: for the owner, the album lookup in photos.list, which fails for anyone else; for a
// client, galleryAccess() in gallery-access.ts.

/**
 * Who the links are for. Viewing links never point at originals; originals go out only
 * through `download`, after the caller's download check (downloads.ts). `watermarkVersion` is
 * the album's watermark's (null: no watermark).
 */
export type Viewer =
	| { kind: 'owner' }
	/** The editor's preview: the owner, seeing what clients will see where copies are ready. */
	| { kind: 'preview'; watermarkVersion: string | null }
	| { kind: 'client'; watermarkVersion: string | null };

type PhotoRow = Awaited<ReturnType<PhotographerData['photos']['list']>>[number];
type FileKeys = Pick<
	PhotoRow,
	| 'hasPreview'
	| 'thumbKey'
	| 'previewKey'
	| 'watermarkVersion'
	| 'watermarkPreviewKey'
	| 'watermarkThumbKey'
>;

/** Shown in place of a photo whose watermarked copy is not made yet. Not a photo of anyone. */
export const PENDING_IMAGE = '/watermark-pending.svg';

/**
 * Which stored copies a viewer may load, or null when they must wait for the watermarked ones.
 * Rule 3: a client of a watermarked album gets only copies made with its current watermark;
 * a clean copy is never the fallback.
 */
export function copiesFor(viewer: Viewer, p: FileKeys): { thumb: string; preview: string } | null {
	const clean = { thumb: p.thumbKey, preview: p.previewKey };
	if (viewer.kind === 'owner' || viewer.watermarkVersion === null) return clean;
	const ready =
		p.watermarkVersion === viewer.watermarkVersion && p.watermarkPreviewKey && p.watermarkThumbKey;
	if (ready) return { thumb: p.watermarkThumbKey!, preview: p.watermarkPreviewKey! };
	return viewer.kind === 'preview' ? clean : null;
}

/**
 * The type an original is downloaded as: image/jpeg for a JPEG, otherwise a plain download
 * (any file may be uploaded; storage's own guess at its type is never used).
 */
export const downloadType = (p: { mimeType: string }) =>
	p.mimeType === 'image/jpeg' ? 'image/jpeg' : 'application/octet-stream';

export function createPhotoLinks(
	storage: Pick<Storage, 'viewLink' | 'downloadLink'>,
	now = () => new Date()
) {
	/**
	 * Thumbnail and preview links for each photo, all expiring at `expiresAt`. A file without a
	 * preview gets none: it shows as a tile with its name and type.
	 */
	async function links<P extends FileKeys>(viewer: Viewer, photos: P[]) {
		const at = now();
		const { expiresAt } = viewLinkWindow(at);
		const withLinks = await Promise.all(
			photos.map(async (p) => {
				if (!p.hasPreview) return { photo: p, thumbUrl: null, previewUrl: null, waiting: false };
				const copies = copiesFor(viewer, p);
				if (!copies)
					return { photo: p, thumbUrl: PENDING_IMAGE, previewUrl: PENDING_IMAGE, waiting: true };
				return {
					photo: p,
					thumbUrl: await storage.viewLink(copies.thumb, at),
					previewUrl: await storage.viewLink(copies.preview, at),
					waiting: false
				};
			})
		);
		return { photos: withLinks, expiresAt };
	}

	/** One thumbnail link per photo ID (dashboard covers, the owner's only). */
	async function thumbs(viewer: { kind: 'owner' }, rows: { id: string; thumbKey: string }[]) {
		const at = now();
		const entries = await Promise.all(
			rows.map(async (r) => [r.id, await storage.viewLink(r.thumbKey, at)] as const)
		);
		return new Map(entries);
	}

	/**
	 * A link that downloads the original under its own file name. Only for a viewer who has
	 * passed the gallery's access check and its download check (downloads.ts). Rule 3: an album
	 * with a watermark gives the clean original here only when downloads are free (owner,
	 * Phase 2 answers).
	 */
	function download(
		p: Pick<PhotoRow, 'originalKey' | 'filename' | 'mimeType'>,
		disposition: string
	) {
		return storage.downloadLink(p.originalKey, disposition, downloadType(p));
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
