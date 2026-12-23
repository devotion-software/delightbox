import type { PhotographerData } from './data/index.ts';

// The photographer's view of clients' favourites (step 16): each list with its photos' file
// names, for the album page, the API and the file-list export.

export type FavouriteListView = {
	id: string;
	/** The client's name, or their email for invited clients. */
	who: string;
	email: string | null;
	updatedAt: string;
	photos: { id: string; filename: string; folder: string | null }[];
};

export async function favouriteLists(
	data: PhotographerData,
	albumId: string
): Promise<FavouriteListView[]> {
	const [lists, photos, folders] = await Promise.all([
		data.favourites.list(albumId),
		data.photos.list(albumId),
		data.folders.list(albumId)
	]);
	const folderName = new Map(folders.map((f) => [f.id, f.name]));
	const byId = new Map(photos.map((p) => [p.id, p]));
	return lists.map((l) => ({
		id: l.id,
		who: l.email ?? l.name ?? 'Unnamed',
		email: l.email,
		updatedAt: l.updatedAt.toISOString(),
		photos: l.photoIds.flatMap((id) => {
			const p = byId.get(id);
			if (!p) return [];
			return [
				{
					id,
					filename: p.filename,
					folder: p.folderId ? (folderName.get(p.folderId) ?? null) : null
				}
			];
		})
	}));
}

/**
 * A spreadsheet cell. Cells starting with = + - @ (or a tab or return) are prefixed with a
 * quote mark so a spreadsheet shows them as text instead of running them as a formula.
 */
function cell(value: string) {
	const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
	return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Rows as a CSV file. */
export const csv = (rows: string[][]) =>
	rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

/** The list as CSV: one row per photo, in the order the client picked them. */
export function favouritesCsv(list: FavouriteListView) {
	return csv([['Filename', 'Folder'], ...list.photos.map((p) => [p.filename, p.folder ?? ''])]);
}

/** File names for pasting into Lightroom's filter (text contains any of: comma-separated). */
export const filenameList = (list: FavouriteListView) =>
	list.photos.map((p) => p.filename).join(', ');

/** A safe download name such as `favourites-ann-smith.csv`. */
export function exportFilename(albumSlug: string, list: FavouriteListView) {
	const who = list.who
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40);
	return `${albumSlug}-favourites${who ? `-${who}` : ''}.csv`;
}
