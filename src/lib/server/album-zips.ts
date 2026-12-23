import type { RequestEvent } from '@sveltejs/kit';
import { apiError } from './auth/access.ts';
import { clientFavourites, forPhotographer } from './data/index.ts';
import { attachment } from './download-name.ts';
import { downloadsAllowed } from './downloads.ts';
import { ownerOf } from './favourites.ts';
import type { Gallery } from './gallery-access.ts';
import { requestedRange } from './http-range.ts';
import { tooManyRequests } from './limits.ts';
import { inAlbumOrder } from './photo-links.ts';
import { checkLimit } from './rate-limit.ts';
import { sha256 } from './secrets.ts';
import { storage } from './storage/index.ts';
import { zipChoice, zipEntries, zipFilename, type ZipChoice } from './zip-entries.ts';
import { createZipSlots } from './zip-slots.ts';
import { createZip, toStream } from './zip.ts';
import { reportError } from './report-error.ts';

// Album zips (step 18): the whole album, one folder, or the visitor's favourites, streamed
// from storage through the app. The caller has passed the gallery's access check
// (withGallery); this adds the same download check as single downloads (downloads.ts).
// Rule 3: like single downloads, a watermarked album gives clean originals only when its
// downloads are free (owner, Phase 2 answers).

/** Zips streaming at once: per IP address, and in this container. */
export const ZIPS_PER_IP = 2;
export const ZIPS_PER_CONTAINER = 6;
const slots = createZipSlots(ZIPS_PER_IP, ZIPS_PER_CONTAINER);
/** A zip whose stream is never read (the client went before it started) frees its slot. */
const UNREAD_SLOT_MS = 30_000;

/** A file in a zip: one in storage under `key`, or `data` already in memory (exports). */
export type StoredEntry = ReturnType<typeof zipEntries>[number] & { data?: Uint8Array };

type Event = Pick<RequestEvent, 'getClientAddress' | 'cookies' | 'url' | 'request'>;

/** The photos a choice covers, in album order, with what the entries need. */
async function photosFor(
	event: Event,
	gallery: Gallery,
	key: string,
	visitor: { email: string | null },
	choice: ZipChoice
) {
	const data = forPhotographer(gallery.photographerId);
	const [folders, all] = await Promise.all([
		data.folders.list(gallery.albumId),
		data.photos.list(gallery.albumId)
	]);
	// Only files that can be downloaded (18 Dec 2026).
	const ordered = inAlbumOrder(
		all.filter((p) => p.downloadable),
		folders.map((f) => f.id)
	);
	switch (choice.kind) {
		case 'album':
			return { photos: ordered, folders };
		case 'folder': {
			const folder = folders.find((f) => f.id === choice.folderId);
			if (!folder) return null;
			return {
				photos: ordered.filter((p) => p.folderId === folder.id),
				folders: null,
				folder: folder.name
			};
		}
		case 'favourites': {
			const owner = ownerOf(event, key, visitor);
			const list = owner ? await clientFavourites.get(gallery, owner) : null;
			const picked = new Set(list?.photoIds ?? []);
			return { photos: ordered.filter((p) => picked.has(p.id)), folders: null };
		}
	}
}

/**
 * A zip of originals. Sent whole, or (once every photo's checksum is known) any byte range of
 * it, so an interrupted download can carry on. `head`: the headers only.
 */
export async function downloadZip(
	event: Event,
	gallery: Gallery,
	key: string,
	visitor: { email: string | null },
	{ head = false } = {}
) {
	if (!downloadsAllowed(gallery)) return apiError(403, 'downloads_off');
	const choice = zipChoice(event.url.searchParams);
	if (!choice) return null;
	if (choice.kind === 'favourites' && !gallery.favouritesEnabled)
		return apiError(403, 'favourites_off');
	const ip = event.getClientAddress();
	const limit = await checkLimit('zipDownload', { ip });
	if (!limit.allowed) return tooManyRequests(limit);

	const found = await photosFor(event, gallery, key, visitor, choice);
	if (!found) return apiError(404, 'not_found');
	if (found.photos.length === 0) return apiError(404, 'no_photos');

	return zipResponse(event, {
		entries: zipEntries(found.photos, found.folders),
		filename: zipFilename(gallery.slug, choice, 'folder' in found ? found.folder : undefined),
		label: `album ${gallery.albumId}`,
		head
	});
}

/**
 * Streams a zip of these entries, after the caller's checks: whole, or (once every photo's
 * checksum is known) any byte range of it. Order downloads (step 28) use it too.
 */
export function zipResponse(
	event: Pick<RequestEvent, 'getClientAddress' | 'request'>,
	{
		entries,
		filename,
		label,
		head = false
	}: { entries: StoredEntry[]; filename: string; label: string; head?: boolean }
) {
	const ip = event.getClientAddress();
	const zip = createZip(entries);
	const headers = new Headers({
		'content-type': 'application/zip',
		'content-disposition': attachment(filename),
		'x-content-type-options': 'nosniff'
	});
	let range = null;
	if (zip.resumable) {
		// Strong, and changes whenever any byte of the zip would.
		const etag = `"${sha256(
			JSON.stringify(entries, (name, value: unknown) => (name === 'data' ? undefined : value))
		).slice(0, 32)}"`;
		headers.set('etag', etag);
		headers.set('accept-ranges', 'bytes');
		range = requestedRange(event.request.headers, zip.size, etag);
	} else headers.set('accept-ranges', 'none');

	if (range === 'unsatisfiable') {
		headers.set('content-range', `bytes */${zip.size}`);
		headers.delete('content-disposition');
		return new Response(null, { status: 416, headers });
	}
	const first = range?.first ?? 0;
	const last = range?.last ?? zip.size - 1;
	headers.set('content-length', String(last - first + 1));
	if (range) headers.set('content-range', `bytes ${first}-${last}/${zip.size}`);
	const status = range ? 206 : 200;
	if (head) return new Response(null, { status, headers });

	const release = slots.take(ip);
	if (!release) return tooManyRequests({ retryAfterSeconds: 60 });
	const unread = setTimeout(release, UNREAD_SLOT_MS);
	unread.unref?.();

	async function* body() {
		clearTimeout(unread);
		try {
			yield* zip.bytes(
				async (i, start) => {
					const { data, key } = entries[i];
					if (data) return new Blob([data.slice(start)]).stream();
					const file = await storage.readFrom(key, start);
					if (!file) throw new Error(`original of entry ${i} is missing`);
					return file;
				},
				first,
				last
			);
		} catch (error) {
			// The client sees a download that stopped short, never a broken zip.
			reportError(error, { source: 'zip', doing: `${label} stopped` });
			throw error;
		}
	}
	return new Response(toStream(body(), release), { status, headers });
}
