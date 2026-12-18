// The kinds of metadata a photographer can choose to keep or remove when uploading (owner,
// 17 Dec 2026). Shared by the browser, the server and the API. Colour profiles and
// orientation are never removed: they change how a picture looks, not what it says.

export const METADATA_KINDS = [
	'location',
	'dates',
	'camera',
	'creator',
	'captions',
	'other'
] as const;
export type MetadataKind = (typeof METADATA_KINDS)[number];

export const KIND_LABELS: Record<MetadataKind, string> = {
	location: 'Location',
	dates: 'Date and time taken',
	camera: 'Camera, lens and settings',
	creator: 'Creator, copyright and contact',
	captions: 'Captions, titles and keywords',
	other: 'Everything else (maker notes, software, edit history, thumbnails)'
};

/** What is removed unless the photographer chooses otherwise: location, as before. */
export const DEFAULT_REMOVE: MetadataKind[] = ['location'];

export const PRESETS = {
	keep: [] as MetadataKind[],
	location: ['location'] as MetadataKind[],
	all: [...METADATA_KINDS] as MetadataKind[]
};

export type Preset = keyof typeof PRESETS | 'custom';

/** In the usual order, each once. */
export const ordered = (kinds: Iterable<MetadataKind>): MetadataKind[] => {
	const set = new Set(kinds);
	return METADATA_KINDS.filter((k) => set.has(k));
};

/** Which preset a set of kinds is, or custom. */
export function presetOf(kinds: readonly MetadataKind[]): Preset {
	const key = ordered(kinds).join(',');
	for (const [name, list] of Object.entries(PRESETS))
		if (list.join(',') === key) return name as Preset;
	return 'custom';
}

/** "Location", "Location and dates", "Nothing": for messages. */
export function describeKinds(kinds: readonly MetadataKind[]) {
	const names = ordered(kinds).map((k, i) => {
		const label = KIND_LABELS[k].replace(/ \(.*\)$/, '');
		return i === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1);
	});
	if (names.length === 0) return 'Nothing';
	if (names.length === 1) return names[0];
	return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * What an album removes: its own choice, or for albums from before 17 Dec 2026, location
 * unless it was set to keep it.
 */
export const albumRemoves = (a: {
	metadataRemove: MetadataKind[] | null;
	keepLocation: boolean;
}): MetadataKind[] => ordered(a.metadataRemove ?? (a.keepLocation ? [] : ['location']));

/** What a photographer's new albums remove. */
export const accountRemoves = (p: { metadataRemove: MetadataKind[] | null }) =>
	ordered(p.metadataRemove ?? DEFAULT_REMOVE);

export const isMetadataKind = (v: unknown): v is MetadataKind =>
	typeof v === 'string' && (METADATA_KINDS as readonly string[]).includes(v);

/** The kinds posted by MetadataChoice (null if the form did not include it). */
export function kindsFromForm(form: FormData, name = 'metadataRemove'): MetadataKind[] | null {
	if (form.get(`${name}Sent`) === null) return null;
	return ordered(form.getAll(name).filter(isMetadataKind));
}

/** "location removed", "nothing removed", "everything removed": for messages. */
export function describeRemoval(kinds: readonly MetadataKind[]) {
	if (kinds.length === 0) return 'nothing removed';
	if (presetOf(kinds) === 'all') return 'all metadata removed';
	return `${describeKinds(kinds).toLowerCase()} removed`;
}
