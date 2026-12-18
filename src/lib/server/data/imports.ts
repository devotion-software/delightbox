// Importing albums from downloads made on other platforms (owner, 18 Dec 2026). The browser
// reads the zips or folders and works out the albums (src/lib/import/plan.ts); this finds or
// makes each album and its folders, so the browser can upload into them through the normal
// upload API. Dropping the same downloads again finds the same album (by its import key) and
// the uploads skip what already arrived.

import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { STARTING_POINTS } from '../../design/starting-points.ts';
import { createAlbum } from './albums.ts';
import { lockPhotographer } from './billing.ts';
import { owned, type Context } from './context.ts';
import { parseInput } from './errors.ts';
import { album, folder, metadataKindsSchema } from './schema.ts';

/** Matches importKey() in src/lib/import/plan.ts. */
export const IMPORT_KEY = /^imp-[0-9a-z]{1,20}$/;
export const MAX_IMPORT_FOLDERS = 500;

const folderName = z.string().trim().min(1).max(120);

const prepareInput = z.strictObject({
	key: z.string().regex(IMPORT_KEY),
	title: z.string().trim().min(1).max(200),
	/** In order. Missing ones are made after the album's own; existing ones are matched by name. */
	folders: z.array(folderName).max(MAX_IMPORT_FOLDERS),
	startingPoint: z.enum(STARTING_POINTS).optional(),
	presetId: z
		.string()
		.regex(/^[0-9a-z]{25}$/)
		.optional(),
	metadataRemove: metadataKindsSchema.optional()
});
export type PrepareImportInput = z.input<typeof prepareInput>;

/** Folder names are matched as the database compares them: ignoring case. */
const same = (name: string) => name.toLocaleLowerCase('en-GB');

export function importFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/**
		 * The album for these downloads, with a folder for every name asked for. Makes them
		 * when missing. `created` says whether the album is new; an existing album keeps its
		 * title, design and metadata choice (the photographer may have changed them since).
		 */
		async prepare(input: PrepareImportInput) {
			const values = parseInput(prepareInput, input);
			return db.transaction(async (tx) => {
				// Two tabs importing the same zips make one album, not two.
				await lockPhotographer(tx, photographerId);
				const [existing] = await tx
					.select({ id: album.id })
					.from(album)
					.where(
						and(
							owned(album, photographerId),
							eq(album.importKey, values.key),
							isNull(album.deletedAt)
						)
					)
					.orderBy(asc(album.createdAt), asc(album.id))
					.limit(1);
				const row = existing
					? await tx
							.select()
							.from(album)
							.where(eq(album.id, existing.id))
							.then((r) => r[0])
					: await createAlbum(
							tx,
							photographerId,
							{
								title: values.title,
								startingPoint: values.startingPoint,
								presetId: values.presetId
							},
							{ importKey: values.key, metadataRemove: values.metadataRemove }
						);

				const scope = and(owned(folder, photographerId), eq(folder.albumId, row.id));
				const current = await tx
					.select({ id: folder.id, name: folder.name })
					.from(folder)
					.where(scope);
				const byName = new Map(current.map((f) => [same(f.name), f]));
				const [{ max }] = await tx
					.select({ max: sql<number | null>`max(${folder.position})` })
					.from(folder)
					.where(scope);
				let position = max === null ? 0 : Number(max) + 1;
				const folders: { name: string; id: string }[] = [];
				for (const name of values.folders) {
					let found = byName.get(same(name));
					if (!found) {
						const [made] = await tx
							.insert(folder)
							.values({ photographerId, albumId: row.id, name, position: position++ })
							.$returningId();
						found = { id: made.id, name };
						byName.set(same(name), found);
					}
					// The name the browser asked for, so it can match its own list exactly.
					folders.push({ name, id: found.id });
				}
				return { album: row, created: !existing, folders };
			});
		}
	};
}
