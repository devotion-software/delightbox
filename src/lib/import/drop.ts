// What the photographer gave the Import screen (owner, 18 Dec 2026): dropped zips and folders,
// or ones chosen with the buttons, turned into import sources for planImport().

import type { ImportSource, SourceFile } from './plan.ts';
import { readZip, ZipError } from './zip.ts';

export type Problem = { name: string; message: string };
export type Gathered = {
	sources: ImportSource[];
	/** Files given on their own, outside a zip or folder: the screen explains what to do. */
	loose: File[];
	problems: Problem[];
};

/** A file with where it sits in what was dropped ("Smith Wedding/Ceremony/1.jpg"). */
export type PathedFile = { file: File; path: string };

export const isZip = (file: File) => /\.zip$/i.test(file.name) || file.type === 'application/zip';

const fromDisk = (file: File, path: string): SourceFile => ({
	path,
	size: file.size,
	lastModified: file.lastModified,
	open: () => Promise.resolve(file)
});

async function zipSource(file: File): Promise<ImportSource | Problem> {
	try {
		const entries = await readZip(file);
		return {
			name: file.name,
			kind: 'zip',
			files: entries.map((e) => ({
				path: e.path,
				size: e.size,
				lastModified: e.lastModified,
				readable: e.readable,
				open: e.open
			}))
		};
	} catch (error) {
		if (error instanceof ZipError) return { name: file.name, message: error.message };
		return { name: file.name, message: "This zip couldn't be read. Try downloading it again." };
	}
}

/**
 * Groups files by the top folder they were dropped or chosen in. Zips inside a folder are
 * imported as albums of their own; a folder holding only zips makes no album itself.
 */
export async function gather(files: PathedFile[]): Promise<Gathered> {
	const out: Gathered = { sources: [], loose: [], problems: [] };
	const folders = new Map<string, SourceFile[]>();
	const zips: File[] = [];
	for (const { file, path } of files) {
		const parts = path.split('/').filter(Boolean);
		if (isZip(file)) zips.push(file);
		else if (parts.length < 2) out.loose.push(file);
		else {
			const top = parts[0];
			folders.set(top, [...(folders.get(top) ?? []), fromDisk(file, parts.slice(1).join('/'))]);
		}
	}
	for (const [name, list] of folders) out.sources.push({ name, kind: 'folder', files: list });
	for (const zip of zips) {
		const result = await zipSource(zip);
		if ('files' in result) out.sources.push(result);
		else out.problems.push(result);
	}
	return out;
}

/** Files from the Choose zips or Choose folder buttons. */
export function fromInput(list: FileList | File[]): PathedFile[] {
	return Array.from(list, (file) => ({ file, path: file.webkitRelativePath || file.name }));
}

/**
 * Files from a drop, folders included. Must be called during the drop event: the browser
 * forgets what was dropped once the event ends. The folders are then read in the background.
 */
export function fromDrop(data: DataTransfer): Promise<PathedFile[]> {
	const entries = Array.from(data.items, (item) =>
		item.kind === 'file' ? item.webkitGetAsEntry() : null
	);
	if (!entries.some(Boolean)) return Promise.resolve(fromInput(data.files));
	return (async () => {
		const out: PathedFile[] = [];
		for (const entry of entries) if (entry) await walk(entry, out);
		return out;
	})();
}

async function walk(entry: FileSystemEntry, out: PathedFile[]) {
	if (entry.isFile) {
		const file = await new Promise<File>((resolve, reject) =>
			(entry as FileSystemFileEntry).file(resolve, reject)
		);
		out.push({ file, path: entry.fullPath.replace(/^\//, '') });
		return;
	}
	const reader = (entry as FileSystemDirectoryEntry).createReader();
	// readEntries gives a batch at a time (100 in Chrome) until it gives none.
	for (;;) {
		const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
			reader.readEntries(resolve, reject)
		);
		if (!batch.length) break;
		for (const child of batch) await walk(child, out);
	}
}
