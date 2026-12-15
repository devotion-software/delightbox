import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startingDesign } from '../../design/starting-points.ts';
import { ConflictError, InvalidInputError } from './errors.ts';
import { MAX_FONTS } from './fonts.ts';
import { album, designPreset, storageDeletion } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';

// Uploaded fonts (step 15).

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
beforeAll(async () => {
	a = await makeAccount(env, 'Font Studio');
});

let n = 0;
const key = (id = a.id) => `${id}/brand/font-${String(n++).padStart(16, 'k')}.woff2`;
const make = (name = 'Brand Sans', k = key()) =>
	a.me.fonts.create({ name, key: k, format: 'woff2', size: 2048 });

describe('uploaded fonts', () => {
	it('adds, lists, renames and refuses bad input', async () => {
		const id = await make('  Brand Serif ');
		const [row] = (await a.me.fonts.list()).filter((f) => f.id === id);
		expect(row).toMatchObject({ name: 'Brand Serif', format: 'woff2', size: 2048 });
		await a.me.fonts.rename(id, 'Brand Serif Bold');
		expect((await a.me.fonts.list()).find((f) => f.id === id)?.name).toBe('Brand Serif Bold');
		await expect(a.me.fonts.rename(id, ' ')).rejects.toThrow(InvalidInputError);
		await expect(
			a.me.fonts.create({
				name: 'x',
				key: `${a.id}/brand/font-${'z'.repeat(16)}.svg`,
				format: 'woff2',
				size: 1
			})
		).rejects.toThrow(InvalidInputError);
		await a.me.fonts.delete(id);
	});

	it('allows at most 10 fonts', async () => {
		const ids = [];
		for (let i = 0; i < MAX_FONTS; i++) ids.push(await make(`Font ${i}`));
		await expect(make('One too many')).rejects.toThrow(ConflictError);
		for (const id of ids) await a.me.fonts.delete(id);
	});

	it('deleting a font moves the albums and presets using it to library fonts', async () => {
		const k = key();
		const id = await make('Display', k);
		const ref = `upload:${id}`;
		const design = startingDesign('editorial');
		await a.me.albums.setDesign(a.albumId, { ...design, fonts: { heading: ref, body: ref } });
		const presetId = await a.me.presets.create('Uses it', {
			...design,
			fonts: { heading: 'Manrope', body: ref }
		});
		const untouched = await a.me.presets.create('Does not', design);

		const usage = await a.me.fonts.usage(id);
		expect(usage.albums.map((x) => x.id)).toEqual([a.albumId]);
		expect(usage.presets.map((x) => x.id)).toEqual([presetId]);

		await a.me.fonts.delete(id);
		const [albumRow] = await env.db.select().from(album).where(eq(album.id, a.albumId));
		expect(albumRow.design.fonts).toEqual({ heading: 'Playfair Display', body: 'Inter' });
		const presets = await env.db
			.select()
			.from(designPreset)
			.where(eq(designPreset.photographerId, a.id));
		expect(presets.find((p) => p.id === presetId)?.design.fonts).toEqual({
			heading: 'Manrope',
			body: 'Inter'
		});
		expect(presets.find((p) => p.id === untouched)?.design).toEqual(design);
		const queued = await env.db
			.select()
			.from(storageDeletion)
			.where(eq(storageDeletion.objectKey, k));
		expect(queued).toHaveLength(1);
		expect(await env.data.isCurrentFont(k)).toBe(false);
	});

	it('account deletion queues every font file', async () => {
		const c = await makeAccount(env, 'Leaving Studio');
		const k = key(c.id);
		await c.me.fonts.create({ name: 'Gone', key: k, format: 'woff2', size: 10 });
		expect(await env.data.isCurrentFont(k)).toBe(true);
		expect(await c.me.purge.account()).toContain(k);
		expect(await env.data.isCurrentFont(k)).toBe(false);
	});
});
