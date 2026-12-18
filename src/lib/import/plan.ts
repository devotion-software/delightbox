// Turning what the photographer dropped (zips, or folders their browser unzipped) into the
// albums an import will make (owner, 18 Dec 2026). Pure: no browser or server calls, so it
// is the same in tests as on the Import screen.
//
// One zip or top-level folder is one album. A single folder wrapping everything is skipped.
// The next level of folders becomes the album's folders; anything deeper joins its top
// folder (albums have one level). A gallery split across zips ("(1 of 3)", "Part 2") is
// joined back into one album.

export const TITLE_MAX = 200;
export const FOLDER_MAX = 120;

export type SourceFile = {
	/** The path inside the zip or folder, with forward slashes. */
	path: string;
	size: number;
	lastModified: number;
	/** False for zip entries packed in a way the browser can't unpack. */
	readable?: boolean;
	open: () => Promise<Blob>;
};

export type ImportSource = {
	/** The zip's file name, or the folder's name. */
	name: string;
	kind: 'zip' | 'folder';
	files: SourceFile[];
};

export type PlannedFile = SourceFile & { name: string };
export type Skipped = { source: string; path: string; reason: 'system' | 'empty' | 'unreadable' };

export type PlannedAlbum = {
	/** The same for the same downloads dropped again, so an import can carry on. */
	key: string;
	title: string;
	sources: string[];
	/** Files not in a folder, then each folder, in order. */
	loose: PlannedFile[];
	folders: { name: string; files: PlannedFile[] }[];
	count: number;
	bytes: number;
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Natural order: IMG_2 before IMG_10. */
export const naturalCompare = (a: string, b: string) =>
	collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

const SYSTEM_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', 'icon\r', '.localized']);

/** Files the photographer never meant to send: macOS and Windows housekeeping. */
export function isSystemFile(path: string) {
	const parts = path.split('/');
	const name = parts.at(-1)!.toLowerCase();
	return parts.some((p) => p === '__MACOSX') || name.startsWith('._') || SYSTEM_NAMES.has(name);
}

const PART = [
	/\s*[([]\s*(?:part\s*)?\d+\s*of\s*\d+\s*[)\]]\s*$/i, // "(1 of 3)", "[part 2 of 3]"
	/[\s_-]*part[\s_-]*\d+\s*$/i, // " - Part 2", "_part2"
	/[\s_-]+\d+\s*of\s*\d+\s*$/i // " 1 of 3"
];

/** The gallery's name, without ".zip" or a "part 2" ending. */
function baseName(name: string) {
	let base = name.replace(/\.zip$/i, '').trim();
	for (const pattern of PART) base = base.replace(pattern, '');
	return base.trim();
}

/** "Smith_Wedding_2025" → "Smith Wedding 2025". Case is left alone. */
export function tidyTitle(name: string) {
	let t = name.replace(/_+/g, ' ');
	if (!/\s/.test(t)) t = t.replace(/-+/g, ' ');
	t = t.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX).trim();
	return t || 'Imported album';
}

const tidyFolder = (name: string) =>
	name.replace(/\s+/g, ' ').trim().slice(0, FOLDER_MAX).trim() || 'Untitled folder';

/** Strips the one folder that wraps everything, if there is one. */
function unwrap(paths: string[]) {
	const split = paths.map((p) => p.split('/').filter(Boolean));
	const first = split[0]?.[0];
	const wrapped =
		split.length > 0 && split.every((parts) => parts.length > 1 && parts[0] === first);
	return wrapped ? split.map((parts) => parts.slice(1)) : split;
}

export function planImport(sources: ImportSource[]) {
	const skipped: Skipped[] = [];
	const byBase = new Map<string, ImportSource[]>();
	for (const s of sources) {
		const base = baseName(s.name).toLowerCase() || s.name.toLowerCase();
		byBase.set(base, [...(byBase.get(base) ?? []), s]);
	}

	const albums: PlannedAlbum[] = [];
	for (const group of byBase.values()) {
		group.sort((a, b) => naturalCompare(a.name, b.name));
		const loose: PlannedFile[] = [];
		const folders = new Map<string, { name: string; files: PlannedFile[] }>();
		for (const source of group) {
			const keep = source.files.filter((f) => {
				const reason = isSystemFile(f.path)
					? 'system'
					: f.readable === false
						? 'unreadable'
						: f.size === 0
							? 'empty'
							: null;
				if (reason) skipped.push({ source: source.name, path: f.path, reason });
				return !reason;
			});
			const parts = unwrap(keep.map((f) => f.path));
			keep.forEach((file, i) => {
				const p = parts[i];
				const planned = { ...file, name: p.at(-1)! };
				if (p.length === 1) loose.push(planned);
				else {
					const name = tidyFolder(p[0]);
					const key = name.toLowerCase();
					const folder = folders.get(key) ?? { name, files: [] };
					folder.files.push(planned);
					folders.set(key, folder);
				}
			});
		}
		const byName = (a: PlannedFile, b: PlannedFile) =>
			naturalCompare(a.name, b.name) || naturalCompare(a.path, b.path);
		loose.sort(byName);
		const ordered = [...folders.values()].sort((a, b) => naturalCompare(a.name, b.name));
		for (const f of ordered) f.files.sort(byName);
		const all = [...loose, ...ordered.flatMap((f) => f.files)];
		if (!all.length) continue;
		const bytes = all.reduce((n, f) => n + f.size, 0);
		const names = group.map((s) => s.name);
		albums.push({
			key: importKey(group[0].kind, names, all.length, bytes),
			title: tidyTitle(baseName(group[0].name) || group[0].name),
			sources: names,
			loose,
			folders: ordered,
			count: all.length,
			bytes
		});
	}
	albums.sort((a, b) => naturalCompare(a.title, b.title));
	return { albums, skipped };
}

/**
 * Identifies the downloads an album came from, so dropping them again carries on in the same
 * album. Short and free of the photographer's file names (it is stored with the album).
 */
export function importKey(kind: string, names: string[], count: number, bytes: number) {
	const text = `${kind}\n${[...names].sort().join('\n')}\n${count}\n${bytes}`;
	// FNV-1a, 64-bit: plenty to tell one photographer's imports apart.
	let h = 0xcbf29ce484222325n;
	for (const byte of new TextEncoder().encode(text)) {
		h ^= BigInt(byte);
		h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
	}
	return `imp-${h.toString(36)}`;
}
