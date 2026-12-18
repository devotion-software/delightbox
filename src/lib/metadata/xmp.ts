import type { MetadataKind } from './kinds.ts';

// XMP is text (RDF/XML). It is never edited property by property here: a packet holding any
// kind being removed is dropped or blanked whole, and every kind it held counts as removed.

const PATTERNS: [MetadataKind, RegExp][] = [
	[
		'location',
		/\bexif:GPS|\bGPS(Lat|Long|Alt|Pos|Coord)|Iptc4xmpCore:Location\b|Iptc4xmpExt:Location|photoshop:(City|State|Country)\b|Iptc4xmpCore:CountryCode/
	],
	[
		'dates',
		/\bxmp:(CreateDate|ModifyDate|MetadataDate)\b|photoshop:DateCreated|exif:DateTime(Original|Digitized)/
	],
	[
		'camera',
		/\btiff:(Make|Model)\b|\baux:|exifEX:(Lens|BodySerial|CameraOwner)|exif:(ExposureTime|FNumber|ISOSpeed|FocalLength|Flash)\b/
	],
	[
		'creator',
		/\bdc:(creator|rights)\b|\bxmpRights:|photoshop:(Credit|Source|AuthorsPosition)\b|Iptc4xmpCore:CreatorContactInfo|\bplus:/
	],
	[
		'captions',
		/\bdc:(title|description|subject)\b|photoshop:(Headline|Instructions)\b|lr:hierarchicalSubject|Iptc4xmpCore:(Scene|SubjectCode)/
	],
	['other', /\bxmpMM:|\bcrs:|xmp:(CreatorTool|Rating|Label)\b|photoshop:History|\bstEvt:|\bxmpDM:/]
];

/** The kinds of metadata an XMP packet holds. Anything unrecognised counts as other. */
export function xmpKinds(text: string): Set<MetadataKind> {
	const found = new Set<MetadataKind>();
	for (const [kind, pattern] of PATTERNS) if (pattern.test(text)) found.add(kind);
	if (found.size === 0 && /<rdf:Description|<x:xmpmeta/.test(text)) found.add('other');
	return found;
}

export const decodeText = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

const EMPTY_PACKET =
	'<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"/><?xpacket end="w"?>';

/**
 * Bytes to overwrite an XMP packet of `length` bytes in place: an empty packet padded with
 * spaces (XMP allows padding), or zeros if there is no room for one.
 */
export function blankXmp(length: number): Uint8Array {
	const out = new Uint8Array(length);
	if (length >= EMPTY_PACKET.length) {
		out.fill(0x20);
		for (let i = 0; i < EMPTY_PACKET.length; i++) out[i] = EMPTY_PACKET.charCodeAt(i);
	}
	return out;
}
