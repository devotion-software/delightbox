// The album's photo layout in the browser: one group per section (no folder first, then each
// folder), each in order. applyPlace mirrors the server's photos.place, so the page can show
// the result of a drag at once and save the same instruction.

export type Placed = { id: string; folderId: string | null };
export type Group<P extends Placed> = { folderId: string | null; photos: P[] };
export type Placement = {
	photoIds: string[];
	folderId: string | null;
	beforePhotoId: string | null;
};

export function buildLayout<P extends Placed>(photos: P[], folderIds: string[]): Group<P>[] {
	return [null, ...folderIds].map((folderId) => ({
		folderId,
		photos: photos.filter((p) => p.folderId === folderId)
	}));
}

/** Every photo, in album order. */
export const inOrder = <P extends Placed>(layout: Group<P>[]) => layout.flatMap((g) => g.photos);

/** The layout after moving `photoIds` (in that order) into a group, before a photo or at the end. */
export function applyPlace<P extends Placed>(layout: Group<P>[], placement: Placement): Group<P>[] {
	const moving = new Set(placement.photoIds);
	const byId = new Map(inOrder(layout).map((p) => [p.id, p]));
	const placed = placement.photoIds.flatMap((id) => {
		const p = byId.get(id);
		return p ? [{ ...p, folderId: placement.folderId }] : [];
	});
	return layout.map((g) => {
		const rest = g.photos.filter((p) => !moving.has(p.id));
		if (g.folderId !== placement.folderId) return { ...g, photos: rest };
		const at = placement.beforePhotoId
			? rest.findIndex((p) => p.id === placement.beforePhotoId)
			: rest.length;
		const i = at < 0 ? rest.length : at;
		return { ...g, photos: [...rest.slice(0, i), ...placed, ...rest.slice(i)] };
	});
}

/**
 * The placement a drop describes: `items` is the target group's list after the drop, with the
 * dragged photo where it landed. The photo after it that is not moving is the anchor.
 */
export function placementFromDrop(
	items: { id: string }[],
	draggedId: string,
	folderId: string | null,
	photoIds: string[]
): Placement {
	const moving = new Set(photoIds);
	const at = items.findIndex((p) => p.id === draggedId);
	const after = items.slice(at + 1).find((p) => !moving.has(p.id));
	return { photoIds, folderId, beforePhotoId: after?.id ?? null };
}

/** True when the placement would change nothing. */
export function changesNothing<P extends Placed>(layout: Group<P>[], placement: Placement) {
	const before = inOrder(layout).map((p) => `${p.id}:${p.folderId}`);
	const after = inOrder(applyPlace(layout, placement)).map((p) => `${p.id}:${p.folderId}`);
	return before.join() === after.join();
}
