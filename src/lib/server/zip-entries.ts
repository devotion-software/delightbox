import { safeFilename } from './download-name.ts';
import { slugify } from './slugs.ts';
import type { ZipEntry } from './zip.ts';

// What goes in an album zip and what everything is called (step 18). Pure, so it is tested
// on its own; album-zips.ts loads the photos and streams the result.

/** Which photos a client asked for. */
export type ZipChoice =
	{ kind: 'album' } | { kind: 'folder'; folderId: string } | { kind: 'favourites' };

const ID = /^[0-9a-z]{25}$/;

/** `?folder={id}`, `?favourites`, or neither for the whole album. null: not a valid choice. */
export function zipChoice(params: URLSearchParams): ZipChoice | null {
	const folder = params.get('folder');
	const favourites = params.has('favourites');
	if (folder !== null && favourites) return null;
	if (folder !== null) return ID.test(folder) ? { kind: 'folder', folderId: folder } : null;
	return favourites ? { kind: 'favourites' } : { kind: 'album' };
}

export type ZipPhoto = {
	id: string;
	folderId: string | null;
	filename: string;
	originalKey: string;
	originalBytes: number;
	crc32: number | null;
	takenAt: Date | null;
	createdAt: Date;
};

/** A folder's name as a folder inside the zip. */
export function folderName(name: string) {
	// Windows drops dots and spaces at the end of a folder name.
	const cleaned = name.trim() ? safeFilename(name).replace(/[. ]+$/, '') : '';
	return cleaned || 'Folder';
}

/** "name.jpg", then "name (2).jpg", "name (3).jpg"; compared ignoring case, as on Windows and Macs. */
export function unique(name: string, taken: Set<string>) {
	const dot = name.lastIndexOf('.');
	const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
	let candidate = name;
	for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
	taken.add(candidate.toLowerCase());
	return candidate;
}

/**
 * Entries for photos already in album order. With `folders`, photos in a folder go inside a
 * folder of that name (the whole album); without, everything sits at the top (one folder, or
 * favourites picked from several).
 */
export function zipEntries(
	photos: ZipPhoto[],
	folders: { id: string; name: string }[] | null
): (ZipEntry & { key: string })[] {
	const paths = new Map<string, string>();
	const topLevel = new Set<string>();
	if (folders) {
		// Folder names are taken first, so a photo called like a folder never collides with it.
		for (const f of folders) paths.set(f.id, `${unique(folderName(f.name), topLevel)}/`);
	}
	const taken = new Map<string, Set<string>>([['', topLevel]]);
	return photos.map((p) => {
		const dir = (folders && p.folderId && paths.get(p.folderId)) || '';
		if (!taken.has(dir)) taken.set(dir, new Set());
		return {
			name: dir + unique(safeFilename(p.filename), taken.get(dir)!),
			size: p.originalBytes,
			crc32: p.crc32,
			modified: p.takenAt ?? p.createdAt,
			key: p.originalKey
		};
	});
}

/** The zip's file name: "rosa-and-theo.zip", "rosa-and-theo-ceremony.zip", "…-favourites.zip". */
export function zipFilename(albumSlug: string, choice: ZipChoice, folder?: string) {
	switch (choice.kind) {
		case 'album':
			return `${albumSlug}.zip`;
		case 'folder':
			return `${albumSlug}-${slugify(folder ?? '', 40, 'folder')}.zip`;
		case 'favourites':
			return `${albumSlug}-favourites.zip`;
	}
}
