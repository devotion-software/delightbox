import type { MetadataKind } from './kinds.ts';

// IPTC-IIM records (in a JPEG's Photoshop block, or a TIFF tag): which kinds they hold. Like
// XMP, a block holding any kind being removed is dropped or blanked whole.

/** Record 2 datasets by kind; everything else counts as other. */
const DATASETS: Record<number, MetadataKind> = {
	5: 'captions', // object name (title)
	25: 'captions', // keywords
	40: 'captions', // special instructions
	105: 'captions', // headline
	120: 'captions', // caption
	55: 'dates',
	60: 'dates',
	62: 'dates',
	63: 'dates',
	80: 'creator', // by-line
	85: 'creator',
	110: 'creator', // credit
	115: 'creator', // source
	116: 'creator', // copyright
	118: 'creator', // contact
	90: 'location', // city
	92: 'location', // sub-location
	95: 'location', // province or state
	100: 'location', // country code
	101: 'location' // country
};

export function iptcKinds(bytes: Uint8Array): Set<MetadataKind> {
	const found = new Set<MetadataKind>();
	let at = 0;
	while (at + 5 <= bytes.length && bytes[at] === 0x1c) {
		const record = bytes[at + 1];
		const dataset = bytes[at + 2];
		let length = (bytes[at + 3] << 8) | bytes[at + 4];
		let header = 5;
		if (length & 0x8000) {
			// Extended length: the next (length & 0x7fff) bytes hold it.
			const n = length & 0x7fff;
			length = 0;
			for (let i = 0; i < n; i++) length = length * 256 + (bytes[at + 5 + i] ?? 0);
			header += n;
		}
		if (record === 2 && dataset !== 0) found.add(DATASETS[dataset] ?? 'other');
		at += header + length;
	}
	return found;
}

/**
 * The kinds in a Photoshop resource block ("8BIM" resources): IPTC (0x0404) by its datasets;
 * any other resource (thumbnails, paths, settings) counts as other.
 */
export function photoshopKinds(bytes: Uint8Array): Set<MetadataKind> {
	const found = new Set<MetadataKind>();
	let at = 0;
	while (at + 12 <= bytes.length) {
		if (!(
			bytes[at] === 0x38 &&
			bytes[at + 1] === 0x42 &&
			bytes[at + 2] === 0x49 &&
			bytes[at + 3] === 0x4d
		))
			break;
		const id = (bytes[at + 4] << 8) | bytes[at + 5];
		const nameLength = bytes[at + 6];
		let p = at + 6 + 1 + nameLength;
		if ((1 + nameLength) % 2) p++; // the name is padded to even
		const size =
			((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
		const data = bytes.subarray(p + 4, p + 4 + size);
		if (id === 0x0404) for (const k of iptcKinds(data)) found.add(k);
		else found.add('other');
		at = p + 4 + size + (size % 2);
	}
	return found;
}
