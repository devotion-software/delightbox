import {
	isExif,
	isExtendedXmp,
	isXmp,
	readSegments,
	TAG_GPS_IFD,
	Tiff,
	xmpHasGps,
	type Segment
} from './read.ts';

// Removes location data from a JPEG without re-encoding it: the picture and every other piece
// of metadata (camera, copyright, colour profile) stay exactly as they were.
//
// - EXIF: the GPS block is wiped, values included, and its entry taken out of the main list.
// - XMP: a packet mentioning GPS coordinates is dropped whole (it is text; editing it in place
//   risks damaging it). Extended XMP chunks are dropped too, since GPS can be split across them.

/** Returns a copy without location data, and whether anything was removed. */
export function removeLocation(input: Uint8Array): { bytes: Uint8Array; removed: boolean } {
	const bytes = input.slice();
	const { segments } = readSegments(bytes);
	let removed = false;
	const drop = new Set<Segment>();

	for (const s of segments) {
		if (isExif(bytes, s)) {
			removed = wipeExifGps(bytes, s) || removed;
		} else if (isExtendedXmp(bytes, s) || (isXmp(bytes, s) && xmpHasGps(bytes, s))) {
			drop.add(s);
		}
	}
	if (drop.size === 0) return { bytes, removed };

	const kept: Uint8Array[] = [];
	let at = 0;
	for (const s of segments) {
		if (!drop.has(s)) continue;
		kept.push(bytes.subarray(at, s.start));
		at = s.end;
	}
	kept.push(bytes.subarray(at));
	const out = new Uint8Array(kept.reduce((n, part) => n + part.length, 0));
	let offset = 0;
	for (const part of kept) {
		out.set(part, offset);
		offset += part.length;
	}
	return { bytes: out, removed: true };
}

function wipeExifGps(bytes: Uint8Array, s: Segment): boolean {
	const tiff = new Tiff(bytes, s.dataStart + 6, s.end);
	const view = tiff.view;
	const abs = (offset: number) => tiff.start + offset;
	let removed = false;

	// Every IFD in the main chain (IFD0, and IFD1 for the thumbnail) may point at GPS.
	const seen = new Set<number>();
	for (let ifd = tiff.firstIfd; ifd && !seen.has(ifd);) {
		seen.add(ifd);
		const entries = tiff.entries(ifd);
		const gps = entries.find((e) => e.tag === TAG_GPS_IFD);
		if (gps) {
			wipeIfd(tiff, tiff.u32(gps.at + 8));
			// Take the entry out: shift the later entries down one place, then move the
			// next-IFD pointer, leaving 12 zero bytes at the end. Nothing points inside an IFD.
			const count = entries.length;
			const tableEnd = ifd + 2 + count * 12;
			const next = tiff.u32(tableEnd);
			bytes.copyWithin(abs(gps.at), abs(gps.at + 12), abs(tableEnd));
			view.setUint16(abs(ifd), count - 1, tiff.little);
			view.setUint32(abs(tableEnd - 12), next, tiff.little);
			bytes.fill(0, abs(tableEnd - 8), abs(tableEnd + 4));
			removed = true;
		}
		const after = tiff.entries(ifd);
		ifd = tiff.u32(ifd + 2 + after.length * 12);
	}
	return removed;
}

/** Zeroes a GPS IFD: each value stored elsewhere, then the table itself. */
function wipeIfd(tiff: Tiff, offset: number) {
	const bytes = new Uint8Array(tiff.view.buffer, tiff.view.byteOffset, tiff.view.byteLength);
	const entries = tiff.entries(offset);
	for (const e of entries) {
		const size = Tiff.valueSize(e.type, e.count);
		if (size > 4) {
			const at = tiff.u32(e.at + 8);
			const from = tiff.start + at;
			bytes.fill(0, Math.max(from, tiff.start), Math.min(from + size, tiff.end));
		}
	}
	bytes.fill(0, tiff.start + offset, tiff.start + offset + 2 + entries.length * 12 + 4);
}
