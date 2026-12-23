import { and, eq, sum } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startingDesign } from '../../design/starting-points.ts';
import { ConflictError, InvalidInputError, NotFoundError } from './errors.ts';
import type { PhotographerData } from './layer.ts';
import { photo, usageSnapshot, invoice } from './schema.ts';
import { insertPhoto, makeAccount, snapshot, testDataLayer, uploadInput } from './test-fixtures.ts';

// CLAUDE.md rule 1: one account cannot read or change another's data.
// Photographer B calls every data-layer function with photographer A's IDs (or a mix of
// both). Each call must fail, and every row A owns must be byte-for-byte unchanged.

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
let b: Awaited<ReturnType<typeof makeAccount>>;

let aFont: string;
let aProductId: string;
let aSizeId: string;
let bFont: string;
let aPrintUploadKey: string;
const fontKey = (id: string, c: string) => `${id}/brand/font-${c.repeat(16)}.woff2`;

beforeAll(async () => {
	a = await makeAccount(env, 'Alpha Studio');
	b = await makeAccount(env, 'Beta Studio');
	// A's album uses A's uploaded font, so deleting it would change A's album.
	aFont = await a.me.fonts.create({
		name: 'Alpha Sans',
		key: fontKey(a.id, 'a'),
		format: 'woff2',
		size: 1000
	});
	bFont = await b.me.fonts.create({
		name: 'Beta Sans',
		key: fontKey(b.id, 'b'),
		format: 'woff2',
		size: 1000
	});
	// A's price list (step 31), for B to try to change.
	const list = await a.me.priceList.replace({
		postagePence: 300,
		products: [
			{
				name: 'Alpha print',
				sizes: [{ label: '', unit: 'in', widthTenths: 100, heightTenths: 80, pricePence: 1500 }]
			}
		]
	});
	aProductId = list.products[0].id;
	aSizeId = list.products[0].sizes[0].id;
	// A's print JPEGs (18 Dec 2026): one finished, one still uploading.
	const kept = await a.me.printJpegs.start(a.photoIds[0], { bytes: 5000 });
	await a.me.printJpegs.finish(a.photoIds[0], kept.upload.key, { width: 4000, height: 3000 });
	aPrintUploadKey = (await a.me.printJpegs.start(a.photoIds[1], { bytes: 6000 })).upload.key;
	const design = startingDesign('studio');
	await a.me.albums.setDesign(a.albumId, {
		...design,
		fonts: { heading: `upload:${aFont}`, body: 'Inter' }
	});
});

type Case = {
	/** `area.function`, matched against the coverage guard below. */
	fn: string;
	does: string;
	call: (bData: PhotographerData) => Promise<unknown>;
	error: typeof NotFoundError | typeof InvalidInputError | typeof ConflictError;
};

// Built lazily: a and b exist only after beforeAll.
const cases = (): Case[] => [
	// Price list (step 31)
	{
		fn: 'priceList.replace',
		does: "renames A's print product",
		call: (d) =>
			d.priceList.replace({
				postagePence: 0,
				products: [
					{
						id: aProductId,
						name: 'Taken',
						sizes: [{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: 100 }]
					}
				]
			}),
		error: NotFoundError
	},
	{
		fn: 'priceList.replace',
		does: "moves A's print size into B's own product",
		call: (d) =>
			d.priceList.replace({
				postagePence: 0,
				products: [
					{
						name: 'Beta print',
						sizes: [
							{
								id: aSizeId,
								label: '',
								unit: 'in',
								widthTenths: 60,
								heightTenths: 40,
								pricePence: 1
							}
						]
					}
				]
			}),
		error: InvalidInputError
	},
	{
		fn: 'priceList.replace',
		does: "reprices A's print size under B's own product",
		call: (d) =>
			d.priceList.replace({
				postagePence: 0,
				products: [
					{
						name: 'Beta print',
						sizes: [
							{
								id: aSizeId,
								label: '',
								unit: 'in',
								widthTenths: 60,
								heightTenths: 40,
								pricePence: 100
							}
						]
					}
				]
			}),
		error: NotFoundError
	},
	// Orders (step 28)
	{
		fn: 'orders.get',
		does: "reads A's order",
		call: (d) => d.orders.get(a.orderId),
		error: NotFoundError
	},
	{
		fn: 'orders.changeStatus',
		does: "marks A's order paid",
		call: (d) => d.orders.changeStatus(a.orderId, ['awaiting_payment'], 'sent'),
		error: NotFoundError
	},
	{
		fn: 'orders.setTracking',
		does: "changes the tracking of A's order",
		call: (d) => d.orders.setTracking(a.orderId, 'AB123'),
		error: NotFoundError
	},
	{
		fn: 'orders.replaceToken',
		does: "replaces the link to A's order",
		call: (d) => d.orders.replaceToken(a.orderId, 'f'.repeat(64)),
		error: NotFoundError
	},
	// Albums
	{
		fn: 'albums.get',
		does: "reads A's album",
		call: (d) => d.albums.get(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'albums.update',
		does: "renames A's album",
		call: (d) => d.albums.update(a.albumId, { title: 'Hijacked' }),
		error: NotFoundError
	},
	{
		fn: 'albums.setDesign',
		does: "restyles A's album",
		call: (d) => d.albums.setDesign(a.albumId, startingDesign('cinematic')),
		error: NotFoundError
	},
	{
		fn: 'albums.setCover',
		does: "clears A's cover",
		call: (d) => d.albums.setCover(a.albumId, { photoId: null }),
		error: NotFoundError
	},
	{
		fn: 'albums.setCover',
		does: "uses A's photo as B's cover",
		call: (d) => d.albums.setCover(b.albumId, { photoId: a.photoIds[0] }),
		error: NotFoundError
	},
	{
		fn: 'albums.setStatus',
		does: "unpublishes A's album",
		call: (d) => d.albums.setStatus(a.albumId, 'draft'),
		error: NotFoundError
	},
	{
		fn: 'albums.delete',
		does: "deletes A's album",
		call: (d) => d.albums.delete(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'albums.restore',
		does: "restores A's deleted album",
		call: (d) => d.albums.restore(a.deletedAlbumId),
		error: NotFoundError
	},
	{
		fn: 'albums.create',
		does: "creates an album from A's preset",
		call: (d) => d.albums.create({ title: 'Copy', presetId: a.presetId }),
		error: NotFoundError
	},

	// Folders
	{
		fn: 'folders.list',
		does: "lists A's folders",
		call: (d) => d.folders.list(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'folders.create',
		does: "adds a folder to A's album",
		call: (d) => d.folders.create(a.albumId, 'Mine now'),
		error: NotFoundError
	},
	{
		fn: 'folders.rename',
		does: "renames A's folder",
		call: (d) => d.folders.rename(a.folderIds[0], 'Hijacked'),
		error: NotFoundError
	},
	{
		fn: 'folders.reorder',
		does: "reorders A's folders",
		call: (d) => d.folders.reorder(a.albumId, [...a.folderIds].reverse()),
		error: NotFoundError
	},
	{
		fn: 'folders.reorder',
		does: "slips A's folder into B's order",
		call: (d) => d.folders.reorder(b.albumId, [...b.folderIds, a.folderIds[0]]),
		error: ConflictError
	},
	{
		fn: 'folders.reorder',
		does: "swaps one of B's folders for A's",
		call: (d) => d.folders.reorder(b.albumId, [b.folderIds[0], a.folderIds[0]]),
		error: ConflictError
	},
	{
		fn: 'folders.delete',
		does: "deletes A's folder",
		call: (d) => d.folders.delete(a.folderIds[0]),
		error: NotFoundError
	},

	// Uploads
	{
		fn: 'uploads.start',
		does: "starts an upload into A's album",
		call: (d) => d.uploads.start(a.albumId, uploadInput('planted.jpg')),
		error: NotFoundError
	},
	{
		fn: 'uploads.start',
		does: "starts an upload into A's folder from B's album",
		call: (d) =>
			d.uploads.start(b.albumId, uploadInput('planted.jpg', { folderId: a.folderIds[0] })),
		error: NotFoundError
	},
	{
		fn: 'uploads.start',
		does: "resumes A's pending upload by its file details",
		call: (d) => d.uploads.start(a.albumId, uploadInput('IMG_pending.jpg')),
		error: NotFoundError
	},
	{
		fn: 'uploads.setMultipart',
		does: "replaces A's multipart ID",
		call: (d) => d.uploads.setMultipart(a.pendingPhotoId, 'hijack', 5),
		error: NotFoundError
	},
	{
		fn: 'uploads.get',
		does: "reads A's pending upload",
		call: (d) => d.uploads.get(a.pendingPhotoId),
		error: NotFoundError
	},
	{
		fn: 'uploads.listPending',
		does: "lists A's pending uploads",
		call: (d) => d.uploads.listPending(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'uploads.finish',
		does: "finishes A's upload",
		call: (d) => d.uploads.finish(a.pendingPhotoId, 'image/jpeg'),
		error: NotFoundError
	},
	{
		fn: 'uploads.cancel',
		does: "cancels A's upload",
		call: (d) => d.uploads.cancel(a.pendingPhotoId),
		error: NotFoundError
	},

	// Photos
	{
		fn: 'photos.delete',
		does: "deletes A's photo",
		call: (d) => d.photos.delete(a.albumId, [a.photoIds[0]]),
		error: NotFoundError
	},
	{
		fn: 'photos.delete',
		does: "deletes A's photo through B's album",
		call: (d) => d.photos.delete(b.albumId, [b.photoIds[0], a.photoIds[0]]),
		error: NotFoundError
	},
	{
		fn: 'photos.get',
		does: "reads one of A's photos (its original's storage key)",
		call: (d) => d.photos.get(a.albumId, a.photoIds[0]),
		error: NotFoundError
	},
	{
		fn: 'photos.get',
		does: "reads A's photo by naming B's own album",
		call: (d) => d.photos.get(b.albumId, a.photoIds[0]),
		error: NotFoundError
	},
	{
		fn: 'photos.list',
		does: "lists A's photos",
		call: (d) => d.photos.list(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'photos.place',
		does: "reorders A's photos",
		call: (d) =>
			d.photos.place(a.albumId, {
				photoIds: [a.folder1Photos[1]],
				folderId: a.folderIds[0],
				beforePhotoId: a.folder1Photos[0]
			}),
		error: NotFoundError
	},
	{
		fn: 'photos.place',
		does: "moves A's photo into B's album",
		call: (d) =>
			d.photos.place(b.albumId, { photoIds: [a.photoIds[0]], folderId: null, beforePhotoId: null }),
		error: NotFoundError
	},
	{
		fn: 'photos.place',
		does: "moves B's and A's photos together",
		call: (d) =>
			d.photos.place(b.albumId, {
				photoIds: [b.photoIds[0], a.photoIds[0]],
				folderId: b.folderIds[1],
				beforePhotoId: null
			}),
		error: NotFoundError
	},
	{
		fn: 'photos.place',
		does: "moves B's photo into A's folder",
		call: (d) =>
			d.photos.place(b.albumId, {
				photoIds: [b.photoIds[0]],
				folderId: a.folderIds[0],
				beforePhotoId: null
			}),
		error: NotFoundError
	},
	{
		fn: 'photos.place',
		does: "places B's photo before A's photo",
		call: (d) =>
			d.photos.place(b.albumId, {
				photoIds: [b.photoIds[0]],
				folderId: null,
				beforePhotoId: a.loosePhotos[0]
			}),
		error: NotFoundError
	},

	// Presets
	{
		fn: 'presets.rename',
		does: "renames A's preset",
		call: (d) => d.presets.rename(a.presetId, 'Hijacked'),
		error: NotFoundError
	},
	{
		fn: 'presets.delete',
		does: "deletes A's preset",
		call: (d) => d.presets.delete(a.presetId),
		error: NotFoundError
	},

	// Access (step 13)
	{
		fn: 'access.get',
		does: "reads A's access settings",
		call: (d) => d.access.get(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'access.set',
		does: "opens A's album to anyone",
		call: (d) => d.access.set(a.albumId, { mode: 'share_link' }),
		error: NotFoundError
	},
	{
		fn: 'access.set',
		does: "sets a PIN on A's album",
		call: (d) => d.access.set(a.albumId, { mode: 'pin', pin: '123456' }),
		error: NotFoundError
	},
	{
		fn: 'access.newInviteLink',
		does: "makes a private link to A's album",
		call: (d) => d.access.newInviteLink(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'access.disableInviteLink',
		does: "switches off A's private link",
		call: (d) => d.access.disableInviteLink(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'access.listInvites',
		does: "lists A's invited addresses",
		call: (d) => d.access.listInvites(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'access.addInvites',
		does: "invites itself to A's album",
		call: (d) => d.access.addInvites(a.albumId, ['intruder@example.com']),
		error: NotFoundError
	},
	{
		fn: 'access.removeInvite',
		does: "removes A's guest from A's album",
		call: (d) => d.access.removeInvite(a.albumId, a.inviteId),
		error: NotFoundError
	},
	{
		fn: 'access.removeInvite',
		does: "removes A's guest through B's own album",
		call: (d) => d.access.removeInvite(b.albumId, a.inviteId),
		error: NotFoundError
	},

	// Branding and gallery emails (step 14)
	{
		fn: 'photographer.setLogo',
		does: "points B's logo at A's stored file",
		call: (d) =>
			d.photographer.setLogo({
				key: `${a.id}/brand/logo-${'a'.repeat(16)}.webp`,
				width: 100,
				height: 50
			}),
		error: InvalidInputError
	},
	{
		fn: 'photographer.setIcon',
		does: "points B's gallery icon at A's stored file",
		call: (d) => d.photographer.setIcon(`${a.id}/brand/icon-${'a'.repeat(16)}.png`),
		error: InvalidInputError
	},
	{
		fn: 'galleryEmails.record',
		does: "records a send on A's album",
		call: (d) => d.galleryEmails.record(a.albumId, [{ email: 'x@example.com', outboxId: a.id }]),
		error: NotFoundError
	},
	{
		fn: 'galleryEmails.list',
		does: 'reads who A emailed',
		call: (d) => d.galleryEmails.list(a.albumId),
		error: NotFoundError
	},

	// Uploaded fonts (step 15)
	{
		fn: 'fonts.create',
		does: "registers A's stored font file as B's",
		call: (d) =>
			d.fonts.create({ name: 'Stolen', key: fontKey(a.id, 'c'), format: 'woff2', size: 1000 }),
		error: InvalidInputError
	},
	{
		fn: 'fonts.rename',
		does: "renames A's font",
		call: (d) => d.fonts.rename(aFont, 'Hijacked'),
		error: NotFoundError
	},
	{
		fn: 'fonts.usage',
		does: "reads which of A's albums use A's font",
		call: (d) => d.fonts.usage(aFont),
		error: NotFoundError
	},
	{
		fn: 'fonts.delete',
		does: "deletes A's font (and would restyle A's album)",
		call: (d) => d.fonts.delete(aFont),
		error: NotFoundError
	},

	// Favourites (step 16)
	{
		fn: 'favourites.list',
		does: "reads A's clients' favourites",
		call: (d) => d.favourites.list(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'favourites.delete',
		does: "removes a list from A's album",
		call: (d) => d.favourites.delete(a.albumId, a.favouriteListId),
		error: NotFoundError
	},
	{
		fn: 'favourites.delete',
		does: "removes A's list by naming B's own album",
		call: (d) => d.favourites.delete(b.albumId, a.favouriteListId),
		error: NotFoundError
	},

	// Watermarks (step 19)
	{
		fn: 'watermarks.get',
		does: "reads A's watermark",
		call: (d) => d.watermarks.get(a.watermarkId),
		error: NotFoundError
	},
	{
		fn: 'watermarks.update',
		does: "changes A's watermark (and so every copy of A's album)",
		call: (d) => d.watermarks.update(a.watermarkId, { opacity: 20 }),
		error: NotFoundError
	},
	{
		fn: 'watermarks.usage',
		does: "reads which of A's albums use A's watermark",
		call: (d) => d.watermarks.usage(a.watermarkId),
		error: NotFoundError
	},
	{
		fn: 'watermarks.delete',
		does: "deletes A's watermark",
		call: (d) => d.watermarks.delete(a.watermarkId),
		error: NotFoundError
	},
	{
		fn: 'watermarks.create',
		does: "makes a watermark from A's stored logo",
		call: (d) =>
			d.watermarks.create({
				kind: 'logo',
				name: 'Stolen',
				logoKey: `${a.id}/brand/watermark-aaaaaaaaaaaaaaaa.png`,
				position: 'centre',
				size: 20,
				opacity: 50
			}),
		error: InvalidInputError
	},
	{
		fn: 'watermarks.create',
		does: "makes a watermark in A's uploaded font",
		call: (d) =>
			d.watermarks.create({
				kind: 'text',
				name: 'Stolen',
				text: 'x',
				font: `upload:${aFont}`,
				colour: '#ffffff',
				position: 'centre',
				size: 20,
				opacity: 50
			}),
		error: InvalidInputError
	},
	{
		fn: 'albums.update',
		does: "puts A's watermark on B's own album",
		call: (d) => d.albums.update(b.albumId, { watermarkId: a.watermarkId }),
		error: NotFoundError
	},
	{
		fn: 'photos.watermarkProgress',
		does: "reads how far A's album's copies have got",
		call: (d) => d.photos.watermarkProgress(a.albumId, 'abcdefghijkl'),
		error: NotFoundError
	},

	// Portfolio (18 Dec 2026)
	{
		fn: 'portfolio.setAlbums',
		does: "lists A's album on B's portfolio",
		call: (d) => d.portfolio.setAlbums([b.albumId, a.secondAlbumId]),
		error: NotFoundError
	},
	{
		fn: 'portfolio.setListed',
		does: "takes A's album off A's portfolio",
		call: (d) => d.portfolio.setListed(a.albumId, false),
		error: NotFoundError
	},
	{
		fn: 'portfolio.isListed',
		does: "reads whether A's album is listed",
		call: (d) => d.portfolio.isListed(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'portfolio.update',
		does: "styles B's portfolio from A's preset",
		call: (d) => d.portfolio.update({ startFrom: { presetId: a.presetId } }),
		error: NotFoundError
	},

	// Album categories (18 Dec 2026)
	{
		fn: 'categories.rename',
		does: "renames A's category",
		call: (d) => d.categories.rename(a.categoryId, 'Mine now'),
		error: NotFoundError
	},
	{
		fn: 'categories.delete',
		does: "deletes A's category",
		call: (d) => d.categories.delete(a.categoryId),
		error: NotFoundError
	},
	{
		fn: 'categories.setForAlbum',
		does: "files A's album in B's own category",
		call: (d) => d.categories.setForAlbum(a.albumId, [b.categoryId]),
		error: NotFoundError
	},
	{
		fn: 'categories.setForAlbum',
		does: "files B's own album in A's category",
		call: (d) => d.categories.setForAlbum(b.albumId, [a.categoryId]),
		error: InvalidInputError
	},
	{
		fn: 'categories.forAlbum',
		does: "reads A's album's categories",
		call: (d) => d.categories.forAlbum(a.albumId),
		error: NotFoundError
	},

	// Imports (18 Dec 2026). Same import key as A's: imports.db.test.ts.
	{
		fn: 'imports.prepare',
		does: "starts an import from A's preset",
		call: (d) =>
			d.imports.prepare({ key: 'imp-iso', title: 'X', folders: [], presetId: a.presetId }),
		error: NotFoundError
	},

	// Per-file selling and print JPEGs (18 Dec 2026)
	{
		fn: 'photos.setSelling',
		does: "makes A's photo view only",
		call: (d) => d.photos.setSelling(a.albumId, [a.photoIds[0]], { downloadable: false }),
		error: NotFoundError
	},
	{
		fn: 'photos.setSelling',
		does: "stops prints of A's photo through B's album",
		call: (d) => d.photos.setSelling(b.albumId, [a.photoIds[0]], { printable: false }),
		error: NotFoundError
	},
	{
		fn: 'printJpegs.start',
		does: "starts a print JPEG for A's photo",
		call: (d) => d.printJpegs.start(a.photoIds[2], { bytes: 1000 }),
		error: NotFoundError
	},
	{
		fn: 'printJpegs.start',
		does: "replaces A's unfinished print JPEG upload",
		call: (d) => d.printJpegs.start(a.photoIds[1], { bytes: 1000 }),
		error: NotFoundError
	},
	{
		fn: 'printJpegs.get',
		does: "reads A's print JPEG upload",
		call: (d) => d.printJpegs.get(a.photoIds[1]),
		error: NotFoundError
	},
	{
		fn: 'printJpegs.finish',
		does: "finishes A's print JPEG upload",
		call: (d) => d.printJpegs.finish(a.photoIds[1], aPrintUploadKey, { width: 4000, height: 3000 }),
		error: NotFoundError
	},
	{
		fn: 'printJpegs.cancel',
		does: "cancels A's print JPEG upload",
		call: (d) => d.printJpegs.cancel(a.photoIds[1]),
		error: NotFoundError
	},
	{
		fn: 'printJpegs.remove',
		does: "removes A's print JPEG",
		call: (d) => d.printJpegs.remove(a.photoIds[0]),
		error: NotFoundError
	},

	// API keys (22 Dec 2026)
	{
		fn: 'apiKeys.delete',
		does: "deletes A's API key",
		call: (d) => d.apiKeys.delete(a.apiKeyId),
		error: NotFoundError
	},

	// Purge
	{
		fn: 'purge.album',
		does: "permanently deletes A's album",
		call: (d) => d.purge.album(a.albumId),
		error: NotFoundError
	},
	{
		fn: 'purge.album',
		does: "permanently deletes A's deleted album",
		call: (d) => d.purge.album(a.deletedAlbumId),
		error: NotFoundError
	}
];

// Functions that take no IDs of another photographer. Each is tested separately below.
const SCOPED_WITHOUT_IDS = [
	'photographer.get',
	'photographer.update',
	'albums.list',
	'albums.listDeleted',
	'albums.storedBytes',
	'presets.list',
	'presets.create',
	'photographer.removeLogo',
	'photographer.removeIcon',
	'photographer.emailWording',
	'photographer.setEmailWording',
	'photographer.metadataDefault',
	'photographer.setMetadataDefault',
	'galleryEmails.countSince',
	'fonts.list',
	'watermarks.list',
	'watermarks.albumCounts',
	'usage.between',
	'usage.since',
	'billing.customer',
	'billing.saveCustomer',
	'billing.saveCard',
	'billing.invoices',
	'billing.unpaid',
	'billing.uploadBlock',
	'billing.spendCap',
	'billing.setSpendCap',
	'purge.account',
	'deletion.summary',
	'deletion.saveCode',
	'deletion.useCode',
	'portfolio.get',
	'categories.list',
	'categories.byAlbum',
	'categories.create',
	'selling.settings',
	'selling.update',
	'selling.setEnabled',
	'selling.saveAccount',
	'selling.setStatus',
	'selling.forgetAccount',
	'orders.list',
	'orders.waitingCount',
	'orders.count',
	'priceList.get',
	'apiKeys.list',
	'apiKeys.create',
	'accountExport.rows'
];

// Functions that take IDs but skip, rather than refuse, ones the caller does not own.
const FILTERS_IDS = ['photos.thumbKeys', 'photos.forPrints', 'fonts.forRefs'];

describe('isolation between photographers', () => {
	it('every data-layer function is covered by an isolation test', () => {
		const all = Object.entries(env.data.forPhotographer(a.id)).flatMap(([area, fns]) =>
			Object.keys(fns).map((fn) => `${area}.${fn}`)
		);
		const covered = new Set([...cases().map((c) => c.fn), ...SCOPED_WITHOUT_IDS, ...FILTERS_IDS]);
		const missing = all.filter((fn) => !covered.has(fn));
		expect(missing, 'add an isolation case for each of these').toEqual([]);
	});

	it("B's calls with A's IDs all fail and leave A's data unchanged", async () => {
		const bData = env.data.forPhotographer(b.id);
		for (const c of cases()) {
			const before = await snapshot(env.db, a.id);
			const error = await c.call(bData).then(
				() => null,
				(e: unknown) => e
			);
			expect(error, `B ${c.does}: expected ${c.error.name}`).toBeInstanceOf(c.error);
			expect(await snapshot(env.db, a.id), `B ${c.does}: A's data changed`).toEqual(before);
		}
	});

	it("lists show only the caller's own items", async () => {
		const bData = env.data.forPhotographer(b.id);
		const aAlbums = [a.albumId, a.secondAlbumId, a.deletedAlbumId];
		for (const row of await bData.albums.list()) expect(aAlbums).not.toContain(row.id);
		for (const row of await bData.albums.listDeleted()) expect(aAlbums).not.toContain(row.id);
		for (const row of await bData.presets.list()) expect(row.id).not.toBe(a.presetId);
		expect(await bData.albums.list()).toHaveLength(2);
		expect(await bData.albums.listDeleted()).toHaveLength(1);
		expect((await bData.categories.list()).map((c) => c.id)).toEqual([b.categoryId]);
		expect([...(await bData.categories.byAlbum()).keys()]).toEqual([b.albumId]);
		// Creating as B: a "Weddings" of A's does not count as B's name being taken.
		const before = await snapshot(env.db, a.id);
		await expect(bData.categories.create('weddings')).rejects.toThrow(/already have/);
		await bData.categories.create('Portraits');
		expect(await snapshot(env.db, a.id)).toEqual(before);
	});

	it("order lists show only the caller's own", async () => {
		const bData = env.data.forPhotographer(b.id);
		const ids = (await bData.orders.list()).map((o) => o.id);
		expect(ids).toEqual([b.orderId]);
		expect(await bData.orders.list(a.albumId)).toEqual([]);
		// Prints come with their own order only (step 33).
		const prints = (await bData.orders.list()).flatMap((o) => o.prints);
		expect(prints.map((p) => [p.orderId, p.photographerId])).toEqual([[b.orderId, b.id]]);
	});

	it("API keys and the account export hold only the caller's own", async () => {
		const bData = env.data.forPhotographer(b.id);
		expect((await bData.apiKeys.list()).map((k) => k.id)).toEqual([b.apiKeyId]);
		const rows = await bData.accountExport.rows();
		expect(rows.photos.map((p) => p.id).sort()).toEqual([...b.photoIds].sort());
		expect(rows.folders.map((f) => f.id).sort()).toEqual([...b.folderIds].sort());
		expect(new Set(rows.favourites.map((f) => f.albumId))).toEqual(new Set([b.albumId]));
		expect(rows.invites).toEqual([{ albumId: b.albumId, email: `guest@${b.id}.test` }]);
		const before = await snapshot(env.db, a.id);
		await bData.apiKeys.create({ name: 'Mine', tokenHash: 'c'.repeat(64), lastFour: 'cccc' });
		expect(await snapshot(env.db, a.id)).toEqual(before);
	});

	it("watermark lists and counts show only the caller's own", async () => {
		const bData = env.data.forPhotographer(b.id);
		expect((await bData.watermarks.list()).map((w) => w.id)).toEqual([b.watermarkId]);
		expect([...(await bData.watermarks.albumCounts()).keys()]).toEqual([b.watermarkId]);
	});

	it("billing reads and changes only the caller's own card and invoices", async () => {
		const aBilling = env.data.forPhotographer(a.id).billing;
		const bBilling = env.data.forPhotographer(b.id).billing;
		await aBilling.saveCustomer(`cus_iso_${a.id}`);
		await aBilling.saveCard({
			paymentMethodId: `pm_iso_${a.id}`,
			brand: 'visa',
			last4: '4242',
			expMonth: 1,
			expYear: 2030
		});
		await env.data.stripeRecords.recordBill({
			photographerId: a.id,
			month: '2030-02',
			averageBytes: 1,
			amountPence: 100
		});
		await env.db.update(invoice).set({ status: 'failed' }).where(eq(invoice.photographerId, a.id));

		expect(await bBilling.customer()).toBeNull();
		expect(await bBilling.invoices()).toEqual([]);
		expect(await bBilling.unpaid()).toEqual([]);
		// B saving a card changes nothing of A's (B has no customer row to change).
		await bBilling.saveCard(null);
		expect((await aBilling.customer()).cardLast4).toBe('4242');
		// B cannot take over A's Stripe customer.
		await expect(bBilling.saveCustomer(`cus_iso_${a.id}`)).rejects.toThrow();
		expect(await aBilling.unpaid()).toHaveLength(1);

		// Limits and upload blocks are each photographer's own.
		await aBilling.setSpendCap(100);
		await bBilling.setSpendCap(5000);
		expect(await aBilling.spendCap()).toBe(100);
		expect(await bBilling.uploadBlock(1, { cardRequired: false })).toBeNull();
		expect((await aBilling.uploadBlock(1, { cardRequired: false }))?.code).toBe('payment_overdue');
		await aBilling.setSpendCap(null);
		await bBilling.setSpendCap(null);
	});

	it("usage reads only the caller's own samples", async () => {
		const day = '2030-01-15';
		await env.db
			.insert(usageSnapshot)
			.values({ photographerId: a.id, day, bytes: 123, takenAt: new Date() });
		const mine = await env.data.forPhotographer(a.id).usage.between(day, day);
		expect(mine.rows).toEqual([{ day, bytes: 123 }]);
		const theirs = await env.data.forPhotographer(b.id).usage.between(day, day);
		expect(theirs).toEqual({ before: null, rows: [] });
	});

	it("fonts.forRefs ignores another photographer's fonts", async () => {
		const bData = env.data.forPhotographer(b.id);
		expect(await bData.fonts.forRefs([`upload:${aFont}`])).toEqual([]);
		const mixed = await bData.fonts.forRefs([`upload:${aFont}`, `upload:${bFont}`, 'Inter']);
		expect(mixed.map((f) => f.id)).toEqual([bFont]);
		expect((await bData.fonts.list()).map((f) => f.id)).toEqual([bFont]);
	});

	it("photos.thumbKeys returns nothing for another photographer's photos", async () => {
		const bData = env.data.forPhotographer(b.id);
		expect(await bData.photos.thumbKeys([...a.photoIds, a.pendingPhotoId])).toEqual([]);
		const mixed = await bData.photos.thumbKeys([a.photoIds[0], b.photoIds[0]]);
		expect(mixed.map((r) => r.id)).toEqual([b.photoIds[0]]);
	});

	it("photos.forPrints returns nothing for another photographer's photos", async () => {
		const bData = env.data.forPhotographer(b.id);
		expect(await bData.photos.forPrints(a.albumId, a.photoIds)).toEqual([]);
		// Even naming B's own album with A's photos.
		expect(await bData.photos.forPrints(b.albumId, [a.photoIds[0], b.photoIds[0]])).toEqual([
			expect.objectContaining({ id: b.photoIds[0] })
		]);
	});

	it("albums.storedBytes counts only the caller's photos", async () => {
		// Give A one more photo, so the two accounts' totals differ.
		await insertPhoto(env.db, a.id, a.albumId, null, 99);
		const bytesOf = async (id: string) => {
			const [row] = await env.db
				.select({ total: sum(photo.originalBytes).mapWith(Number) })
				.from(photo)
				.where(and(eq(photo.photographerId, id), eq(photo.uploadStatus, 'ready')));
			return row.total;
		};
		// Print JPEGs count too (18 Dec 2026): A has one of 5000 bytes.
		const [aTotal, bTotal] = [(await bytesOf(a.id)) + 5000, await bytesOf(b.id)];
		expect(aTotal).toBeGreaterThan(bTotal);
		expect(await env.data.forPhotographer(b.id).albums.storedBytes()).toBe(bTotal);
		expect(await env.data.forPhotographer(a.id).albums.storedBytes()).toBe(aTotal);
	});

	it("photographer.get and update touch only the caller's row", async () => {
		const before = await snapshot(env.db, a.id);
		const bData = env.data.forPhotographer(b.id);
		expect((await bData.photographer.get()).id).toBe(b.id);
		await bData.photographer.update({ businessName: 'Beta Renamed', brandColour: '#123456' });
		await bData.photographer.setEmailWording({ subject: 'B', message: 'B' });
		await bData.photographer.removeLogo();
		await bData.photographer.removeIcon();
		await bData.photographer.setMetadataDefault(['location', 'camera']);
		expect(await snapshot(env.db, a.id)).toEqual(before);
		expect(await env.data.forPhotographer(a.id).photographer.metadataDefault()).toEqual([
			'location'
		]);
		expect((await env.data.forPhotographer(a.id).photographer.emailWording()).custom).toBe(false);
	});

	it('creating as B never adds rows to A', async () => {
		const before = await snapshot(env.db, a.id);
		const bData = env.data.forPhotographer(b.id);
		await bData.albums.create({ title: 'New' });
		await bData.presets.create('New', startingDesign('studio'));
		expect(await snapshot(env.db, a.id)).toEqual(before);
	});

	it("purging B's account deletes nothing of A's", async () => {
		const c = await makeAccount(env, 'Gamma Studio');
		const before = await snapshot(env.db, a.id);
		await env.data.forPhotographer(c.id).purge.account();
		expect(await snapshot(env.db, a.id)).toEqual(before);
		const gone = await snapshot(env.db, c.id);
		expect(Object.values(gone).every((rows) => rows.length === 0)).toBe(true);
	});

	it('refuses to build a data layer without a valid photographer ID', () => {
		for (const bad of ['', "' OR 1=1 --", 'A'.repeat(25), a.id + 'x']) {
			expect(() => env.data.forPhotographer(bad)).toThrow();
		}
	});
});
