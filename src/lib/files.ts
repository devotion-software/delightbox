// Files of any type (owner, 17 Dec 2026). Shared by the server and the browser.

/**
 * Whether prints can be made from a file. The server makes print files from the original, and
 * it reads only JPEGs; other formats get a print JPEG of their own in a later step.
 */
export const canPrint = (p: { mimeType: string; hasPreview: boolean }) =>
	p.hasPreview && p.mimeType === 'image/jpeg';

/** A short name for a file's type, from its extension: "NEF", "MP4", "PDF"; "File" if none. */
export function fileTypeLabel(filename: string) {
	const ext = /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1];
	return ext ? ext.toUpperCase() : 'File';
}
