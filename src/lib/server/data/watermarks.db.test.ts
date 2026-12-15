import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError } from './errors.ts';
import { album, storageDeletion } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';
import { MAX_WATERMARKS } from './watermarks.ts';

// Watermarks (step 19).

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
beforeAll(async () => {
	a = await makeAccount(env, 'Mark Studio');
});

const text = (name: string) =>
	({
		kind: 'text',
		name,
		text: '© Mark Studio',
		font: 'Playfair Display',
		colour: '#ffffff',
		position: 'bottom-right',
		size: 25,
		opacity: 50
	}) as const;
const logo = (name: string, n: string) =>
	({
		kind: 'logo',
		name,
		logoKey: `${a.id}/brand/watermark-${n.padStart(16, 'x')}.png`,
		position: 'tiled',
		size: 15,
		opacity: 30
	}) as const;

describe('watermarks', () => {
	it('gives every edit a new version, and keeps text and logo settings apart', async () => {
		const w = await a.me.watermarks.create(text('Corner text'));
		expect(w).toMatchObject({ kind: 'text', logoKey: null, size: 25, opacity: 50 });
		expect(w.version).toMatch(/^[0-9a-z]{12}$/);
		const edited = await a.me.watermarks.update(w.id, { position: 'centre', text: 'Proof' });
		expect(edited).toMatchObject({ position: 'centre', text: 'Proof' });
		expect(edited.version).not.toBe(w.version);

		await expect(a.me.watermarks.update(w.id, { logoKey: logo('', '1').logoKey })).rejects.toThrow(
			InvalidInputError
		);
		const l = await a.me.watermarks.create(logo('Logo', '1'));
		await expect(a.me.watermarks.update(l.id, { text: 'x' })).rejects.toThrow(InvalidInputError);
		await expect(
			a.me.watermarks.create({ ...text('Bad'), size: 80 }) // over 50%
		).rejects.toThrow(InvalidInputError);
		await expect(a.me.watermarks.create({ ...text('Bad'), colour: 'red' })).rejects.toThrow(
			InvalidInputError
		);
		await expect(a.me.watermarks.create({ ...text('Bad'), font: 'Comic Sans' })).rejects.toThrow(
			InvalidInputError
		);
	});

	it('replacing a logo queues the old copy; deleting one queues its logo', async () => {
		const l = await a.me.watermarks.create(logo('Logo two', '2'));
		await a.me.watermarks.update(l.id, { logoKey: logo('', '3').logoKey });
		const queued = async (key: string) =>
			(await env.db.select().from(storageDeletion).where(eq(storageDeletion.objectKey, key)))
				.length;
		expect(await queued(logo('', '2').logoKey)).toBe(1);
		await a.me.watermarks.delete(l.id);
		expect(await queued(logo('', '3').logoKey)).toBe(1);
	});

	it('cannot delete a watermark an album uses, deleted albums included', async () => {
		const w = await a.me.watermarks.create(text('In use'));
		await a.me.albums.update(a.albumId, { watermarkId: w.id });
		expect((await a.me.watermarks.usage(w.id)).map((u) => u.id)).toEqual([a.albumId]);
		expect((await a.me.watermarks.albumCounts()).get(w.id)).toBe(1);
		await expect(a.me.watermarks.delete(w.id)).rejects.toThrow(ConflictError);

		await a.me.albums.delete(a.albumId);
		await expect(a.me.watermarks.delete(w.id)).rejects.toThrow(ConflictError);
		await a.me.albums.restore(a.albumId);

		await a.me.albums.update(a.albumId, { watermarkId: null });
		const [row] = await env.db.select().from(album).where(eq(album.id, a.albumId));
		expect(row.watermarkId).toBeNull();
		await a.me.watermarks.delete(w.id);
		expect((await a.me.watermarks.list()).map((x) => x.id)).not.toContain(w.id);
	});

	it(`keeps at most ${MAX_WATERMARKS}`, async () => {
		const b = await makeAccount(env, 'Many Marks');
		for (let i = (await b.me.watermarks.list()).length; i < MAX_WATERMARKS; i++)
			await b.me.watermarks.create({ ...text(`Mark ${i}`) });
		await expect(b.me.watermarks.create(text('One more'))).rejects.toThrow(ConflictError);
	});

	it('deletes an account whose albums use its watermarks', async () => {
		const c = await makeAccount(env, 'Leaving');
		await c.me.albums.update(c.albumId, { watermarkId: c.watermarkId });
		const keys = await c.me.purge.account();
		expect(keys.length).toBeGreaterThan(0);
	});
});
