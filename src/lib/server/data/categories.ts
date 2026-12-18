import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireAlbum } from './albums.ts';
import { lockPhotographer } from './billing.ts';
import { owned, type Context, type Executor } from './context.ts';
import {
	ConflictError,
	dbErrno,
	ER_DUP_ENTRY,
	InvalidInputError,
	NotFoundError,
	parseInput
} from './errors.ts';
import { album, albumCategory, albumCategoryLink } from './schema.ts';

// Album categories (owner, 18 Dec 2026): the photographer's own labels for finding albums on
// the dashboard. An album can be in several. Only the photographer sees them.

export const MAX_CATEGORIES = 50;
const categoryName = z
	.string()
	.trim()
	.min(1, 'Name the category')
	.max(60, 'Keep it under 60 characters');

async function requireCategory(exec: Executor, photographerId: string, categoryId: string) {
	const [row] = await exec
		.select()
		.from(albumCategory)
		.where(and(eq(albumCategory.id, categoryId), owned(albumCategory, photographerId)));
	if (!row) throw new NotFoundError('Category');
	return row;
}

const taken = (e: unknown) =>
	dbErrno(e) === ER_DUP_ENTRY
		? new ConflictError('category_exists', 'You already have a category with that name.')
		: e;

export function categoryFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** A to Z, with how many live albums are in each. */
		async list() {
			const rows = await db
				.select()
				.from(albumCategory)
				.where(owned(albumCategory, photographerId))
				.orderBy(asc(albumCategory.name), asc(albumCategory.id));
			const counts = await db
				.select({
					categoryId: albumCategoryLink.categoryId,
					n: sql<number>`count(*)`.mapWith(Number)
				})
				.from(albumCategoryLink)
				.innerJoin(album, and(eq(album.id, albumCategoryLink.albumId), isNull(album.deletedAt)))
				.where(owned(albumCategoryLink, photographerId))
				.groupBy(albumCategoryLink.categoryId);
			const byCategory = new Map(counts.map((c) => [c.categoryId, c.n]));
			return rows.map((c) => ({ ...c, albumCount: byCategory.get(c.id) ?? 0 }));
		},

		/** Each album's categories, for the dashboard: album ID → category IDs. */
		async byAlbum() {
			const rows = await db
				.select({ albumId: albumCategoryLink.albumId, categoryId: albumCategoryLink.categoryId })
				.from(albumCategoryLink)
				.where(owned(albumCategoryLink, photographerId));
			const map = new Map<string, string[]>();
			for (const r of rows) map.set(r.albumId, [...(map.get(r.albumId) ?? []), r.categoryId]);
			return map;
		},

		async create(name: string) {
			const value = parseInput(categoryName, name);
			return db.transaction(async (tx) => {
				// Two at once cannot both slip under the limit.
				await lockPhotographer(tx, photographerId);
				const [count] = await tx
					.select({ n: sql<number>`count(*)`.mapWith(Number) })
					.from(albumCategory)
					.where(owned(albumCategory, photographerId));
				if (count.n >= MAX_CATEGORIES)
					throw new ConflictError(
						'too_many_categories',
						`You can have up to ${MAX_CATEGORIES} categories.`
					);
				try {
					const [created] = await tx
						.insert(albumCategory)
						.values({ photographerId, name: value })
						.$returningId();
					return requireCategory(tx, photographerId, created.id);
				} catch (e) {
					throw taken(e);
				}
			});
		},

		async rename(categoryId: string, name: string) {
			const value = parseInput(categoryName, name);
			await requireCategory(db, photographerId, categoryId);
			try {
				await db
					.update(albumCategory)
					.set({ name: value })
					.where(and(eq(albumCategory.id, categoryId), owned(albumCategory, photographerId)));
			} catch (e) {
				throw taken(e);
			}
		},

		/** Its albums are kept; they just leave the category. */
		async delete(categoryId: string) {
			await requireCategory(db, photographerId, categoryId);
			await db
				.delete(albumCategory)
				.where(and(eq(albumCategory.id, categoryId), owned(albumCategory, photographerId)));
		},

		/** An album's categories: exactly these (an empty list takes it out of all). */
		async setForAlbum(albumId: string, categoryIds: string[]) {
			const ids = [...new Set(parseInput(z.array(z.string()).max(MAX_CATEGORIES), categoryIds))];
			await db.transaction(async (tx) => {
				await requireAlbum(tx, photographerId, albumId);
				if (ids.length) {
					const mine = await tx
						.select({ id: albumCategory.id })
						.from(albumCategory)
						.where(and(owned(albumCategory, photographerId), inArray(albumCategory.id, ids)));
					if (mine.length !== ids.length)
						throw new InvalidInputError('Unknown category', [
							{ path: ['categoryIds'], message: 'Unknown category' }
						]);
				}
				await tx
					.delete(albumCategoryLink)
					.where(
						and(owned(albumCategoryLink, photographerId), eq(albumCategoryLink.albumId, albumId))
					);
				if (ids.length)
					await tx
						.insert(albumCategoryLink)
						.values(ids.map((categoryId) => ({ albumId, categoryId, photographerId })));
			});
		},

		/** One album's categories. */
		async forAlbum(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			const rows = await db
				.select({ id: albumCategoryLink.categoryId })
				.from(albumCategoryLink)
				.where(
					and(owned(albumCategoryLink, photographerId), eq(albumCategoryLink.albumId, albumId))
				);
			return rows.map((r) => r.id);
		}
	};
}
