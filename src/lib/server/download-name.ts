// The Content-Disposition for a downloaded photo (step 17): saved under its own file name.
// Pure, so it is unit-tested without storage.

/** Characters no file system or header should get: controls, quotes, slashes and the like. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE = /[\u0000-\u001f\u007f"\\/:*?<>|]/g;

/** The name to save as: unsafe characters become "_", and it never ends up empty. */
export function safeFilename(filename: string) {
	const cleaned = filename.normalize('NFC').replace(UNSAFE, '_').trim().slice(0, 200);
	return cleaned.replace(/^\.+/, '') || 'photo.jpg';
}

/**
 * `attachment` with a plain ASCII name for old clients and the exact UTF-8 name (RFC 6266,
 * RFC 8187) for the rest.
 */
export function attachment(filename: string) {
	const name = safeFilename(filename);
	const plain = name
		.normalize('NFKD')
		.replace(/[^\x20-\x7e]/g, '')
		.replace(/%/g, '_')
		.trim();
	// A name that was all non-Latin letters keeps its extension: "写真.jpg" becomes "photo.jpg".
	const ascii = !plain ? 'photo.jpg' : plain.startsWith('.') ? `photo${plain}` : plain;
	const encoded = encodeURIComponent(name).replace(
		/['()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
