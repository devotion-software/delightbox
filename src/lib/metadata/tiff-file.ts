import { editJpeg } from './jpeg.ts';
import type { MetadataKind } from './kinds.ts';
import type { ByteSource } from './source.ts';
import { editTiff, type MetadataFound } from './tiff.ts';

// TIFF files and the many camera raw formats built on TIFF (CR2, NEF, ARW, DNG, ORF, RW2,
// PEF and others). Edited in place. In raw files, camera data and maker notes always stay:
// raw software needs them to develop the photo. A raw file may also carry its own small JPEGs
// with EXIF of their own (Panasonic's, for one); with `embedded`, those are found and edited
// in place too (the browser does this; the server's check reads only the main structure).

/** How far through a raw file embedded JPEGs are looked for. */
const EMBEDDED_SCAN_MAX = 512 * 1024 * 1024;
const WINDOW = 4 * 1024 * 1024;

export async function editTiffFile(
	src: ByteSource,
	remove: ReadonlySet<MetadataKind>,
	options: { removable: ReadonlySet<MetadataKind>; embedded: boolean }
): Promise<MetadataFound> {
	const result = await editTiff(src, 0, remove, { removable: options.removable, thumbnail: false });
	if (!options.embedded) return result;
	const limit = Math.min(src.size, EMBEDDED_SCAN_MAX);
	for (let start = 0; start < limit; start += WINDOW) {
		const window = await src.read(start, WINDOW + 16);
		for (let i = 0; i + 10 < window.length && start + i < limit; i++) {
			// A JPEG that starts with an APP1 EXIF or XMP segment: FF D8 FF E1.
			if (
				window[i] !== 0xff ||
				window[i + 1] !== 0xd8 ||
				window[i + 2] !== 0xff ||
				window[i + 3] !== 0xe1
			)
				continue;
			try {
				const r = await editJpeg(src, remove, {
					removable: options.removable,
					inPlace: true,
					base: start + i
				});
				r.found.forEach((k) => result.found.add(k));
				r.removed.forEach((k) => result.removed.add(k));
				result.edits.push(...r.edits);
			} catch {
				// Not a JPEG after all (sensor data can look like one): skip it.
			}
		}
	}
	return result;
}
