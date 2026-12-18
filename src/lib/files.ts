// Files of any type (owner, 17 Dec 2026). Shared by the server and the browser.

/**
 * Whether a file can be offered for prints (18 Dec 2026): the photographer allows it, clients
 * can see it to choose a crop (it has a preview), and there is a JPEG to print from: its print
 * JPEG, or the original when that is a JPEG.
 */
export const canPrint = (p: {
	mimeType: string;
	hasPreview: boolean;
	printable: boolean;
	printKey: string | null;
}) => p.printable && p.hasPreview && (p.printKey !== null || p.mimeType === 'image/jpeg');

/** Whether a file still needs a print JPEG before it can be printed. */
export const needsPrintJpeg = (p: {
	mimeType: string;
	hasPreview: boolean;
	printable: boolean;
	printKey: string | null;
}) => p.printable && p.hasPreview && p.printKey === null && p.mimeType !== 'image/jpeg';

/** A short name for a file's type, from its extension: "NEF", "MP4", "PDF"; "File" if none. */
export function fileTypeLabel(filename: string) {
	const ext = /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1];
	return ext ? ext.toUpperCase() : 'File';
}
