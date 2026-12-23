// Test-only helpers for *.db.test.ts files. Never imported by app code.
import { asc, eq } from 'drizzle-orm';
import { startingDesign } from '../../design/starting-points.ts';
import { newId } from '../ids.ts';
import { createDb } from './db.ts';
import { createDataLayer } from './layer.ts';
import {
	album,
	apiKey,
	albumCategory,
	albumCategoryLink,
	albumInvite,
	billingCustomer,
	clientOrder,
	clientOrderItem,
	clientOrderPrint,
	clientSession,
	deletionCode,
	designPreset,
	emailOutbox,
	favourite,
	favouriteList,
	folder,
	invoice,
	photo,
	photoUpload,
	photographer,
	printProduct,
	printSize,
	printUpload,
	rateLimit,
	sellerAccount,
	uploadedFont,
	usageSnapshot,
	watermark
} from './schema.ts';
import type { StartUploadInput } from './uploads.ts';

export function testDataLayer() {
	const url = process.env.TEST_DATABASE_URL;
	if (!url) throw new Error('TEST_DATABASE_URL is not set');
	const { db, pool } = createDb(url);
	const clock = { now: new Date() };
	const data = createDataLayer({ db, now: () => clock.now });
	return { db, pool, data, clock };
}

type Db = ReturnType<typeof testDataLayer>['db'];

/** Inserts a photo directly: creating photos belongs to upload (step 8). */
export async function insertPhoto(
	db: Db,
	photographerId: string,
	albumId: string,
	folderId: string | null,
	position: number
) {
	const id = newId();
	const base = `${photographerId}/${albumId}/${id}`;
	await db.insert(photo).values({
		id,
		photographerId,
		albumId,
		folderId,
		position,
		filename: `IMG_${position}.jpg`,
		mimeType: 'image/jpeg',
		width: 6000,
		height: 4000,
		originalBytes: 20_000_000,
		originalKey: `${base}/original`,
		previewKey: `${base}/preview`,
		thumbKey: `${base}/thumb`,
		uploadStatus: 'ready'
	});
	return id;
}

/**
 * A photographer with one full live album (two folders, photos in each and one loose,
 * a cover), a second live album, a deleted album and a preset.
 */
export async function makeAccount(env: ReturnType<typeof testDataLayer>, name: string) {
	const { db, data } = env;
	const { id } = await data.createPhotographer({ businessName: name });
	const me = data.forPhotographer(id);

	const main = await me.albums.create({ title: `${name} wedding`, shootDate: '2026-06-14' });
	const f1 = await me.folders.create(main.id, 'Getting ready');
	const f2 = await me.folders.create(main.id, 'Ceremony');
	const p1 = await insertPhoto(db, id, main.id, f1.id, 0);
	const p2 = await insertPhoto(db, id, main.id, f1.id, 1);
	const p3 = await insertPhoto(db, id, main.id, f2.id, 0);
	const loose = await insertPhoto(db, id, main.id, null, 0);
	await me.albums.setStatus(main.id, 'published');
	await me.albums.setCover(main.id, { photoId: p1, focalX: 30, focalY: 60 });

	const second = await me.albums.create({ title: `${name} family`, startingPoint: 'studio' });
	const gone = await me.albums.create({ title: `${name} old` });
	await me.albums.delete(gone.id);
	const presetId = await me.presets.create('Dark', startingDesign('cinematic'));
	const [invite] = await me.access.addInvites(main.id, [`guest@${id}.test`]);
	const { photo: pendingPhoto } = await me.uploads.start(main.id, uploadInput('IMG_pending.jpg'));
	await me.uploads.setMultipart(pendingPhoto.id, `mp-${id}`, 8 * 1024 * 1024);
	const gallery = { albumId: main.id, photographerId: id };
	await data.clientFavourites.add(gallery, { email: `guest@${id}.test` }, p1);
	await data.clientFavourites.add(gallery, { tokenHash: `t${id}`.padEnd(64, '0') }, p3, 'Ann');
	const [favouriteList] = await me.favourites.list(main.id);
	// A watermark on the draft album (the published one stays unwatermarked for gallery tests).
	const mark = await me.watermarks.create({
		kind: 'text',
		name: 'Corner',
		text: `© ${name}`,
		font: 'Inter',
		colour: '#ffffff',
		position: 'bottom-right',
		size: 30,
		opacity: 60
	});
	await me.albums.update(second.id, { watermarkId: mark.id });
	// A category holding the main album (18 Dec 2026).
	const category = await me.categories.create('Weddings');
	await me.categories.setForAlbum(main.id, [category.id]);
	// On the portfolio (18 Dec 2026), which is switched on.
	await me.portfolio.setAlbums([main.id]);
	await me.portfolio.update({ enabled: true });
	// An order placed with online payment off (step 28).
	const order = await data.clientOrders.create({
		photographerId: id,
		albumId: main.id,
		albumTitle: main.title,
		tokenHash: `o${id}`.padEnd(64, '0'),
		buyerEmail: `buyer@${id}.test`,
		buyerName: 'Bea Buyer',
		payment: 'offline',
		stripeAccountId: null,
		lines: [{ kind: 'photo', photoId: p1, filename: 'IMG_0001.jpg', pence: 300 }],
		// A print too (step 33), so isolation covers its rows.
		prints: [
			{
				photoId: p1,
				filename: 'IMG_0001.jpg',
				productName: 'Lustre print',
				size: { label: '', unit: 'in', widthTenths: 60, heightTenths: 40 },
				unitPence: 500,
				quantity: 1,
				crop: { x: 0, y: 0, w: 1, h: 1 }
			}
		],
		postagePence: 350,
		shipping: {
			name: 'Bea Buyer',
			line1: '1 High Street',
			line2: null,
			city: 'Leeds',
			county: null,
			postcode: 'LS1 1AA',
			country: 'GB'
		}
	});

	const key = await me.apiKeys.create({
		name: 'Website',
		tokenHash: `a${id}`.padEnd(64, '0').replace(/[^0-9a-f]/g, '0'),
		lastFour: id.slice(-4)
	});

	return {
		id,
		me,
		apiKeyId: key.id,
		albumId: main.id,
		urlKey: main.urlKey,
		secondAlbumId: second.id,
		deletedAlbumId: gone.id,
		folderIds: [f1.id, f2.id],
		folder1Photos: [p1, p2],
		folder2Photos: [p3],
		loosePhotos: [loose],
		photoIds: [p1, p2, p3, loose],
		pendingPhotoId: pendingPhoto.id,
		presetId,
		inviteId: invite.id,
		favouriteListId: favouriteList.id,
		watermarkId: mark.id,
		orderId: order.id,
		categoryId: category.id
	};
}

/** A valid upload request for a 20 MB original (multipart-sized). */
export const uploadInput = (filename: string, overrides: Partial<StartUploadInput> = {}) => ({
	filename,
	originalBytes: 20_000_000,
	previewBytes: 800_000,
	thumbBytes: 90_000,
	width: 6000,
	height: 4000,
	takenAt: '2026-06-14T13:05:00Z',
	fingerprint: `20000000-${filename.length}`,
	...overrides
});

/** Every row a photographer owns, in a stable order, for before/after comparison. */
export async function snapshot(db: Db, photographerId: string) {
	const byId = <T extends { id: string }>(rows: T[]) =>
		rows.sort((a, b) => a.id.localeCompare(b.id));
	return {
		photographer: await db.select().from(photographer).where(eq(photographer.id, photographerId)),
		albums: byId(await db.select().from(album).where(eq(album.photographerId, photographerId))),
		folders: byId(await db.select().from(folder).where(eq(folder.photographerId, photographerId))),
		photos: byId(
			await db
				.select()
				.from(photo)
				.where(eq(photo.photographerId, photographerId))
				.orderBy(asc(photo.id))
		),
		presets: byId(
			await db.select().from(designPreset).where(eq(designPreset.photographerId, photographerId))
		),
		uploads: await db
			.select()
			.from(photoUpload)
			.where(eq(photoUpload.photographerId, photographerId))
			.orderBy(asc(photoUpload.photoId)),
		printUploads: await db
			.select()
			.from(printUpload)
			.where(eq(printUpload.photographerId, photographerId))
			.orderBy(asc(printUpload.photoId)),
		invites: byId(
			await db.select().from(albumInvite).where(eq(albumInvite.photographerId, photographerId))
		),
		clientSessions: byId(
			await db.select().from(clientSession).where(eq(clientSession.photographerId, photographerId))
		),
		fonts: byId(
			await db.select().from(uploadedFont).where(eq(uploadedFont.photographerId, photographerId))
		),
		favouriteLists: byId(
			await db.select().from(favouriteList).where(eq(favouriteList.photographerId, photographerId))
		),
		favourites: await db
			.select()
			.from(favourite)
			.where(eq(favourite.photographerId, photographerId))
			.orderBy(asc(favourite.listId), asc(favourite.photoId)),
		watermarks: byId(
			await db.select().from(watermark).where(eq(watermark.photographerId, photographerId))
		),
		usage: await db
			.select()
			.from(usageSnapshot)
			.where(eq(usageSnapshot.photographerId, photographerId))
			.orderBy(asc(usageSnapshot.day)),
		billingCustomer: await db
			.select()
			.from(billingCustomer)
			.where(eq(billingCustomer.photographerId, photographerId)),
		invoices: byId(
			await db.select().from(invoice).where(eq(invoice.photographerId, photographerId))
		),
		deletionCodes: await db
			.select()
			.from(deletionCode)
			.where(eq(deletionCode.photographerId, photographerId)),
		sellerAccount: await db
			.select()
			.from(sellerAccount)
			.where(eq(sellerAccount.photographerId, photographerId)),
		orders: byId(
			await db.select().from(clientOrder).where(eq(clientOrder.photographerId, photographerId))
		),
		orderItems: byId(
			await db
				.select()
				.from(clientOrderItem)
				.where(eq(clientOrderItem.photographerId, photographerId))
		),
		orderPrints: byId(
			await db
				.select()
				.from(clientOrderPrint)
				.where(eq(clientOrderPrint.photographerId, photographerId))
		),
		printProducts: byId(
			await db.select().from(printProduct).where(eq(printProduct.photographerId, photographerId))
		),
		printSizes: byId(
			await db.select().from(printSize).where(eq(printSize.photographerId, photographerId))
		),
		categories: byId(
			await db.select().from(albumCategory).where(eq(albumCategory.photographerId, photographerId))
		),
		apiKeys: byId(await db.select().from(apiKey).where(eq(apiKey.photographerId, photographerId))),
		categoryLinks: await db
			.select()
			.from(albumCategoryLink)
			.where(eq(albumCategoryLink.photographerId, photographerId))
			.orderBy(asc(albumCategoryLink.albumId), asc(albumCategoryLink.categoryId))
	};
}

/** Empties system tables that tests count across (email quotas, rate limits). */
export async function clearSystemTables(db: Db) {
	await db.delete(emailOutbox);
	await db.delete(rateLimit);
}
