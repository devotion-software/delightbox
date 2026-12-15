import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { galleryDesignSchema } from '../../design/schema.ts';
import { owned, type Context } from './context.ts';
import { NotFoundError, parseInput } from './errors.ts';
import { designPreset } from './schema.ts';

const name = z.string().trim().min(1).max(80);

export function presetFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const mine = (presetId: string) =>
		and(eq(designPreset.id, presetId), owned(designPreset, photographerId));

	return {
		list() {
			return db
				.select()
				.from(designPreset)
				.where(owned(designPreset, photographerId))
				.orderBy(asc(designPreset.name));
		},

		async create(presetName: string, design: unknown) {
			const values = {
				name: parseInput(name, presetName),
				design: parseInput(galleryDesignSchema, design)
			};
			const [row] = await db
				.insert(designPreset)
				.values({ photographerId, ...values })
				.$returningId();
			return row.id;
		},

		async rename(presetId: string, presetName: string) {
			const value = parseInput(name, presetName);
			const [result] = await db.update(designPreset).set({ name: value }).where(mine(presetId));
			if (result.affectedRows === 0) throw new NotFoundError('Preset');
		},

		async delete(presetId: string) {
			const [result] = await db.delete(designPreset).where(mine(presetId));
			if (result.affectedRows === 0) throw new NotFoundError('Preset');
		}
	};
}
