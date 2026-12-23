import { forPhotographer } from '#lib/server/data/index.ts';
import type { PageServerLoad } from './$types';

// Account → Export (22 Dec 2026). The downloads are /api/v1/me/export and
// /api/v1/albums/{id}/export.

export const load: PageServerLoad = async ({ locals }) => {
	const data = forPhotographer(locals.photographerId!);
	const [albums, { photos }] = await Promise.all([data.albums.list(), data.accountExport.rows()]);
	const open = new Set(albums.filter((a) => !a.takenDownAt).map((a) => a.id));
	const originals = new Map<string, number>();
	let prints = 0;
	let printBytes = 0;
	for (const p of photos) {
		if (!open.has(p.albumId)) continue;
		originals.set(p.albumId, (originals.get(p.albumId) ?? 0) + p.originalBytes);
		if (p.printKey && p.printBytes) {
			prints++;
			printBytes += p.printBytes;
		}
	}
	return {
		albums: albums.map((a) => ({
			id: a.id,
			title: a.title,
			photoCount: a.photoCount,
			bytes: originals.get(a.id) ?? 0,
			takenDown: a.takenDownAt !== null
		})),
		totalBytes: [...originals.values()].reduce((n, b) => n + b, 0),
		prints,
		printBytes
	};
};
