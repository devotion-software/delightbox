import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError, NotFoundError } from './data/errors.ts';
import { photo, photographer, printUpload, storageDeletion, user } from './data/schema.ts';
import { makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { newId } from './ids.ts';
import { createOrders } from './orders.ts';
import { sha256 } from './secrets.ts';

// Per-file selling (18 Dec 2026): each file can be downloadable or view only, and printable or
// not; a file that is not a JPEG prints from a print JPEG, which counts towards storage.
// Tenancy of these functions is in data/isolation.db.test.ts.

const env = testDataLayer();
afterAll(() => env.pool.end());

let orders: ReturnType<typeof createOrders>;
beforeEach(() => {
	env.clock.now = new Date();
	orders = createOrders({
		data: env.data,
		gateway: null,
		sendEmail: () => Promise.resolve(),
		origin: 'https://delightbox.test',
		appName: 'Delightbox',
		now: () => env.clock.now
	});
});

/** A photographer selling downloads their own way (£3 each, £8 the album) and prints. */
async function seller(name: string) {
	const a = await makeAccount(env, name);
	const userId = newId();
	const now = new Date();
	await env.db
		.insert(user)
		.values({ id: userId, name, email: `${userId}@selling.test`, createdAt: now, updatedAt: now });
	await env.db.update(photographer).set({ userId }).where(eq(photographer.id, a.id));
	const me = env.data.forPhotographer(a.id);
	await me.selling.update({ onlinePayment: false, paymentInstructions: 'Bank transfer' });
	await me.albums.update(a.albumId, {
		downloadMode: 'paid',
		photoPricePence: 300,
		albumPricePence: 800
	});
	const list = await me.priceList.replace({
		postagePence: 350,
		products: [
			{
				name: 'Lustre print',
				sizes: [{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: 500 }]
			}
		]
	});
	await me.albums.update(a.albumId, { printOrdersEnabled: true });
	const gallery = async () => (await env.data.findGalleryByKey(a.urlKey))!;
	return { ...a, me, gallery, sizeId: list.products[0].sizes[0].id };
}

const buyer = { email: 'bea@example.test', name: 'Bea Buyer' };
const address = {
	name: 'Bea Buyer',
	line1: '1 High Street',
	line2: '',
	city: 'Leeds',
	county: '',
	postcode: 'LS1 1AA'
};
const FULL = { x: 0, y: 0, w: 1, h: 1 };
const failure = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(e: unknown) => e
	);

async function row(id: string) {
	const [p] = await env.db.select().from(photo).where(eq(photo.id, id));
	return p;
}
const queued = async (key: string) =>
	(await env.db.select().from(storageDeletion).where(eq(storageDeletion.objectKey, key))).length;

describe('choosing what clients can do with each file', () => {
	it('new files can be downloaded and printed; a selection changes together', async () => {
		const a = await seller('Selling switches');
		expect(await row(a.photoIds[0])).toMatchObject({ downloadable: true, printable: true });
		expect(
			await a.me.photos.setSelling(a.albumId, [a.photoIds[0], a.photoIds[1]], {
				downloadable: false
			})
		).toBe(2);
		expect(await row(a.photoIds[0])).toMatchObject({ downloadable: false, printable: true });
		expect(await row(a.photoIds[1])).toMatchObject({ downloadable: false, printable: true });
		await a.me.photos.setSelling(a.albumId, [a.photoIds[0]], {
			downloadable: true,
			printable: false
		});
		expect(await row(a.photoIds[0])).toMatchObject({ downloadable: true, printable: false });
	});

	it('refuses nothing to change, and photos not all in this album', async () => {
		const a = await seller('Selling refused');
		expect(await failure(a.me.photos.setSelling(a.albumId, [a.photoIds[0]], {}))).toBeInstanceOf(
			InvalidInputError
		);
		expect(
			await failure(
				a.me.photos.setSelling(a.secondAlbumId, [a.photoIds[0]], { downloadable: false })
			)
		).toBeInstanceOf(NotFoundError);
		expect(await row(a.photoIds[0])).toMatchObject({ downloadable: true });
	});
});

describe('view-only files', () => {
	it('cannot be bought one by one, and the whole album leaves them out', async () => {
		const a = await seller('View only orders');
		await a.me.photos.setSelling(a.albumId, [a.photoIds[0]], { downloadable: false });
		// Asked for one by one: left out of the price, like a photo no longer in the album.
		const single = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0], a.photoIds[1]],
			wholeAlbum: false,
			...buyer
		});
		const one = (await env.data.clientOrders.byTokenHash(sha256(single.token)))!;
		expect(one.totalPence).toBe(300);
		expect(one.items.map((i) => i.photoId)).toEqual([a.photoIds[1]]);

		const whole = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [],
			wholeAlbum: true,
			...buyer
		});
		const album = (await env.data.clientOrders.byTokenHash(sha256(whole.token)))!;
		const paid = await orders.markPaid(a.id, album.id);
		const unlocked = (await orders.photosFor(paid)).map((p) => p.id);
		expect(unlocked).not.toContain(a.photoIds[0]);
		expect(unlocked).toContain(a.photoIds[1]);
		// Made downloadable again later, the whole album covers it again.
		await a.me.photos.setSelling(a.albumId, [a.photoIds[0]], { downloadable: true });
		expect((await orders.photosFor(paid)).map((p) => p.id)).toContain(a.photoIds[0]);
	});

	it('a photo bought on its own stays bought if the photographer stops selling it', async () => {
		const a = await seller('Bought then view only');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[2]],
			wholeAlbum: false,
			...buyer
		});
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		const paid = await orders.markPaid(a.id, order.id);
		await a.me.photos.setSelling(a.albumId, [a.photoIds[2]], { downloadable: false });
		expect((await orders.photosFor(paid)).map((p) => p.id)).toEqual([a.photoIds[2]]);
	});
});

describe('prints of each file', () => {
	const place = async (a: Awaited<ReturnType<typeof seller>>, photoId: string) =>
		failure(
			orders.place(await a.gallery(), a.urlKey, {
				photoIds: [],
				wholeAlbum: false,
				...buyer,
				prints: [{ id: 'p', photoId, sizeId: a.sizeId, quantity: 1, crop: FULL }],
				shipping: address
			})
		);

	it('are refused once the photographer stops them', async () => {
		const a = await seller('No prints');
		await a.me.photos.setSelling(a.albumId, [a.photoIds[0]], { printable: false });
		expect(await place(a, a.photoIds[0])).toBeInstanceOf(InvalidInputError);
		expect(await place(a, a.photoIds[1])).toBeNull();
	});

	it('of a file that is not a JPEG need its print JPEG', async () => {
		const a = await seller('Print JPEG orders');
		await env.db.update(photo).set({ mimeType: 'image/heic' }).where(eq(photo.id, a.photoIds[0]));
		expect(await place(a, a.photoIds[0])).toBeInstanceOf(InvalidInputError);
		const added = await a.me.printJpegs.start(a.photoIds[0], { bytes: 30_000_000 });
		await a.me.printJpegs.finish(a.photoIds[0], added.upload.key, { width: 6000, height: 4000 });
		expect(await place(a, a.photoIds[0])).toBeNull();
		// Removed again: no longer printable.
		await a.me.printJpegs.remove(a.photoIds[0]);
		expect(await place(a, a.photoIds[0])).toBeInstanceOf(InvalidInputError);
	});
});

describe('print JPEGs', () => {
	it('count towards storage while uploading and once kept', async () => {
		const a = await seller('Print JPEG storage');
		const before = await a.me.albums.storedBytes();
		const block = () => a.me.billing.uploadBlock(0, { cardRequired: false });
		expect(await block()).toBeNull();
		const started = await a.me.printJpegs.start(a.photoIds[0], { bytes: 7_000_000 });
		// Uploads in progress count towards the checks, not yet towards what is stored.
		expect(await a.me.albums.storedBytes()).toBe(before);
		await a.me.printJpegs.finish(a.photoIds[0], started.upload.key, { width: 6000, height: 4000 });
		expect(await a.me.albums.storedBytes()).toBe(before + 7_000_000);
		expect(await row(a.photoIds[0])).toMatchObject({
			printBytes: 7_000_000,
			printWidth: 6000,
			printHeight: 4000,
			printBackedUpAt: null
		});
		expect(
			await env.db.select().from(printUpload).where(eq(printUpload.photoId, a.photoIds[0]))
		).toEqual([]);
	});

	it('are refused by the spending cap like any upload', async () => {
		const a = await seller('Print JPEG cap');
		// About £1.00 a month stored; 400 MB more would take it past a £1 limit.
		await env.db
			.update(photo)
			.set({ originalBytes: 21_090_000_000 })
			.where(eq(photo.id, a.photoIds[3]));
		await a.me.billing.setSpendCap(100);
		const error = await failure(a.me.printJpegs.start(a.photoIds[0], { bytes: 400_000_000 }));
		expect(error).toBeInstanceOf(ConflictError);
		expect((error as ConflictError).code).toBe('spending_cap');
	});

	it('cannot be added to a file without a preview', async () => {
		const a = await seller('Print JPEG no preview');
		await env.db.update(photo).set({ hasPreview: false }).where(eq(photo.id, a.photoIds[0]));
		const error = await failure(a.me.printJpegs.start(a.photoIds[0], { bytes: 1000 }));
		expect((error as ConflictError).code).toBe('no_preview');
	});

	it('queue the files they replace, cancel or remove for deletion', async () => {
		const a = await seller('Print JPEG deletions');
		const first = await a.me.printJpegs.start(a.photoIds[0], { bytes: 1000 });
		// Started again before it finished: the first upload's key goes.
		const second = await a.me.printJpegs.start(a.photoIds[0], { bytes: 2000 });
		expect(second.upload.key).not.toBe(first.upload.key);
		expect(await queued(first.upload.key)).toBe(1);
		// The first can no longer be finished: it was never checked as the photo's.
		expect(
			await failure(
				a.me.printJpegs.finish(a.photoIds[0], first.upload.key, { width: 6000, height: 4000 })
			)
		).toBeInstanceOf(ConflictError);
		await a.me.printJpegs.finish(a.photoIds[0], second.upload.key, { width: 6000, height: 4000 });
		// Replaced: the old print JPEG goes once the new one is in.
		const third = await a.me.printJpegs.start(a.photoIds[0], { bytes: 3000 });
		expect(await queued(second.upload.key)).toBe(0);
		await a.me.printJpegs.finish(a.photoIds[0], third.upload.key, { width: 6000, height: 4000 });
		expect(await queued(second.upload.key)).toBe(1);
		// Cancelled.
		const fourth = await a.me.printJpegs.start(a.photoIds[0], { bytes: 4000 });
		await a.me.printJpegs.cancel(a.photoIds[0]);
		expect(await queued(fourth.upload.key)).toBe(1);
		expect((await row(a.photoIds[0])).printKey).toBe(third.upload.key);
		// Removed.
		await a.me.printJpegs.remove(a.photoIds[0]);
		expect(await queued(third.upload.key)).toBe(1);
		expect(await row(a.photoIds[0])).toMatchObject({ printKey: null, printBytes: null });
		expect(await failure(a.me.printJpegs.remove(a.photoIds[0]))).toBeInstanceOf(NotFoundError);
	});

	it('go with their photo when it is deleted', async () => {
		const a = await seller('Print JPEG photo deleted');
		const kept = await a.me.printJpegs.start(a.photoIds[0], { bytes: 1000 });
		await a.me.printJpegs.finish(a.photoIds[0], kept.upload.key, { width: 6000, height: 4000 });
		const uploading = await a.me.printJpegs.start(a.photoIds[0], { bytes: 2000 });
		await a.me.photos.delete(a.albumId, [a.photoIds[0]]);
		expect(await queued(kept.upload.key)).toBe(1);
		expect(await queued(uploading.upload.key)).toBe(1);
	});

	it('are backed up once, unless replaced meanwhile', async () => {
		const a = await seller('Print JPEG backups');
		const { upload } = await a.me.printJpegs.start(a.photoIds[1], { bytes: 1234 });
		await a.me.printJpegs.finish(a.photoIds[1], upload.key, { width: 6000, height: 4000 });
		const due = async () =>
			(await env.data.housekeeping.printBackups.due(10_000)).filter((d) => d.id === a.photoIds[1]);
		expect(await due()).toEqual([{ id: a.photoIds[1], key: upload.key, bytes: 1234 }]);
		// Copied, but replaced before it was marked: not marked.
		const next = await a.me.printJpegs.start(a.photoIds[1], { bytes: 99 });
		await a.me.printJpegs.finish(a.photoIds[1], next.upload.key, { width: 6000, height: 4000 });
		await env.data.housekeeping.printBackups.markDone([{ id: a.photoIds[1], key: upload.key }]);
		expect(await due()).toEqual([{ id: a.photoIds[1], key: next.upload.key, bytes: 99 }]);
		await env.data.housekeeping.printBackups.markDone([
			{ id: a.photoIds[1], key: next.upload.key }
		]);
		expect(await due()).toEqual([]);
	});

	it('left unfinished for a day are found for cancelling', async () => {
		const a = await seller('Print JPEG abandoned');
		await a.me.printJpegs.start(a.photoIds[2], { bytes: 1000 });
		const found = async () =>
			(await env.data.housekeeping.abandonedPrintUploads(10_000)).filter(
				(u) => u.photoId === a.photoIds[2]
			);
		expect(await found()).toEqual([]);
		env.clock.now = new Date(env.clock.now.getTime() + 2 * 86_400_000);
		expect(await found()).toEqual([{ photographerId: a.id, photoId: a.photoIds[2] }]);
		// In a deleted album it waits for the album's purge instead (cancelling would fail).
		await a.me.albums.delete(a.albumId);
		expect(await found()).toEqual([]);
	});
});
