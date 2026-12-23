import type { RequestEvent } from '@sveltejs/kit';
import { crc32 } from 'node:zlib';
import { zipResponse, type StoredEntry } from './album-zips.ts';
import { apiError } from './auth/access.ts';
import { shippingOf } from './data/orders.ts';
import { forPhotographer, type PhotographerData } from './data/index.ts';
import { csv } from './favourite-lists.ts';
import { tooManyRequests } from './limits.ts';
import { inAlbumOrder } from './photo-links.ts';
import { checkLimit } from './rate-limit.ts';
import { slugify } from './slugs.ts';
import { storage } from './storage/index.ts';
import { albumView } from './views.ts';
import { folderName, unique, zipEntries } from './zip-entries.ts';

// The account export (owner, 22 Dec 2026): everything a photographer has here, as ordinary
// folders and files. The same account always gives the same bytes, so a large download that
// drops can carry on (album-zips.ts zipResponse). Nothing secret goes in: PINs, passwords and
// links are stored hashed and are left out altogether.

export const EXPORTS = ['everything', 'data', 'prints'] as const;
export type ExportKind = (typeof EXPORTS)[number];

type Event = Pick<RequestEvent, 'getClientAddress' | 'request' | 'locals'>;
type Rows = Awaited<ReturnType<PhotographerData['accountExport']['rows']>>;
type Album = Awaited<ReturnType<PhotographerData['albums']['list']>>[number];

const encoder = new TextEncoder();

function fileEntry(name: string, body: string | Uint8Array, modified: Date): StoredEntry {
	const data = typeof body === 'string' ? encoder.encode(body) : body;
	return { name, data, size: data.length, crc32: crc32(data), modified, key: '' };
}

/** Each album's folder name in the zip, unique ignoring case. Oldest album first. */
function albumFolders(albums: Album[]) {
	const taken = new Set<string>();
	return new Map(albums.map((a) => [a.id, unique(folderName(a.title), taken)]));
}

/** An album's originals, in its folders, below `dir`. */
function originals(rows: Rows, albumId: string, dir = '') {
	const folders = rows.folders.filter((f) => f.albumId === albumId);
	const photos = inAlbumOrder(
		rows.photos.filter((p) => p.albumId === albumId),
		folders.map((f) => f.id)
	);
	return zipEntries(photos, folders).map((e) => ({ ...e, name: dir + e.name }));
}

/** Print JPEGs, named after their photo. Their checksums are not kept, so they cannot resume. */
function printJpegs(rows: Rows, albums: Album[], names: Map<string, string>): StoredEntry[] {
	return albums.flatMap((a) => {
		const taken = new Set<string>();
		return rows.photos
			.filter((p) => p.albumId === a.id && p.printKey && p.printBytes)
			.map((p) => ({
				name: `${names.get(a.id)}/${unique(`${folderName(p.filename.replace(/\.[^.]+$/, ''))}.jpg`, taken)}`,
				size: p.printBytes!,
				crc32: null,
				modified: p.takenAt ?? p.createdAt,
				key: p.printKey!
			}));
	});
}

const pounds = (pence: number) => (pence / 100).toFixed(2);
const iso = (d: Date | null) => d?.toISOString() ?? '';

const README = `Your Delightbox export

Account data/   your account, albums, clients' favourites, orders, price list and bills
  account.json    everything in one file, for moving to other software
  *.csv           the same lists for a spreadsheet
  Branding/       your logo, browser icon and uploaded fonts
Albums/         your original files, in the same folders as your albums
                (only in the full export)

Not included:
- album PINs, passwords and private links: we store them scrambled and cannot read them
- albums in Recently deleted: restore them first if you want them
- the photos of any album removed by Delightbox
- print JPEGs you uploaded: they have their own download on the Export page
`;

/** The account's records and branding files, below "Account data/". */
async function dataEntries(data: PhotographerData, albums: Album[], rows: Rows) {
	const [me, wording, categories, byAlbum, presets, watermarks, fonts, priceList, orders] =
		await Promise.all([
			data.photographer.get(),
			data.photographer.emailWording(),
			data.categories.list(),
			data.categories.byAlbum(),
			data.presets.list(),
			data.watermarks.list(),
			data.fonts.list(),
			data.priceList.get(),
			data.orders.list()
		]);
	const [portfolio, bills] = await Promise.all([data.portfolio.get(), data.billing.invoices(1200)]);

	const albumTitle = new Map(albums.map((a) => [a.id, a.title]));
	const folderTitle = new Map(rows.folders.map((f) => [f.id, f.name]));
	const photoById = new Map(rows.photos.map((p) => [p.id, p]));
	const categoryName = new Map(categories.map((c) => [c.id, c.name]));
	const folderOf = (id: string | null) => (id ? (folderTitle.get(id) ?? '') : '');

	const lists = new Map<string, Rows['favourites']>();
	for (const f of rows.favourites) lists.set(f.listId, [...(lists.get(f.listId) ?? []), f]);

	const account = {
		format: 'delightbox-export/1',
		studio: {
			businessName: me.businessName,
			address: me.slug,
			brandColour: me.brandColour,
			createdAt: me.createdAt,
			emailWording: wording,
			sellingEnabled: me.sellingEnabled,
			paymentInstructions: me.paymentInstructions,
			defaultPhotoPricePence: me.defaultPhotoPricePence,
			defaultAlbumPricePence: me.defaultAlbumPricePence
		},
		portfolio,
		categories: categories.map((c) => ({ id: c.id, name: c.name })),
		albums: albums.map((a) => ({
			...albumView(a),
			categories: (byAlbum.get(a.id) ?? []).map((id) => categoryName.get(id)).sort(),
			invitedEmails: rows.invites.filter((i) => i.albumId === a.id).map((i) => i.email),
			galleryEmails: rows.emails
				.filter((e) => e.albumId === a.id)
				.map((e) => ({ to: e.email, sentAt: e.sentAt })),
			folders: rows.folders
				.filter((f) => f.albumId === a.id)
				.map((f) => ({ id: f.id, name: f.name })),
			photos: rows.photos
				.filter((p) => p.albumId === a.id)
				.map((p) => ({
					id: p.id,
					filename: p.filename,
					folderId: p.folderId,
					position: p.position,
					type: p.mimeType,
					width: p.width,
					height: p.height,
					bytes: p.originalBytes,
					takenAt: p.takenAt,
					uploadedAt: p.createdAt,
					downloadable: p.downloadable,
					printable: p.printable
				})),
			favourites: [...lists.values()]
				.filter(([first]) => first.albumId === a.id)
				.map((picks) => ({
					name: picks[0].name,
					email: picks[0].email,
					photos: picks.map((p) => ({ photoId: p.photoId, pickedAt: p.pickedAt }))
				}))
		})),
		presets: presets.map((p) => ({ name: p.name, design: p.design, createdAt: p.createdAt })),
		watermarks: watermarks.map((w) => ({
			name: w.name,
			kind: w.kind,
			text: w.text,
			font: w.font,
			colour: w.colour,
			position: w.position,
			size: w.size,
			opacity: w.opacity
		})),
		fonts: fonts.map((f) => ({ id: f.id, name: f.name, format: f.format })),
		priceList,
		orders: orders.map((o) => ({
			number: o.number,
			status: o.status,
			payment: o.payment,
			albumTitle: o.albumTitle,
			buyerName: o.buyerName,
			buyerEmail: o.buyerEmail,
			totalPence: o.totalPence,
			postagePence: o.postagePence,
			refundedPence: o.refundedPence,
			placedAt: o.createdAt,
			paidAt: o.paidAt,
			refundedAt: o.refundedAt,
			tracking: o.tracking,
			postTo: shippingOf(o),
			downloads: o.items.map((i) => ({
				kind: i.kind,
				photoId: i.photoId,
				filename: i.filename,
				pricePence: i.pricePence
			})),
			prints: o.prints.map((p) => ({
				photoId: p.photoId,
				filename: p.filename,
				product: p.productName,
				size: {
					label: p.sizeLabel,
					unit: p.unit,
					width: p.widthTenths / 10,
					height: p.heightTenths / 10
				},
				quantity: p.quantity,
				unitPence: p.unitPence,
				pricePence: p.pricePence,
				crop: {
					x: p.cropX / 1e6,
					y: p.cropY / 1e6,
					w: p.cropW / 1e6,
					h: p.cropH / 1e6
				}
			}))
		})),
		bills: bills.map((b) => ({
			month: b.month,
			averageBytes: b.averageBytes,
			amountPence: b.amountPence,
			status: b.status,
			number: b.number
		})),
		storageByDay: rows.usage
	};

	// Dated by the newest thing in it, not by now, so the zip's bytes do not change each time.
	const modified = new Date(
		Math.max(...[me, ...albums, ...orders].map((r) => r.updatedAt.getTime()))
	);
	const add = (name: string, body: string | Uint8Array) =>
		fileEntry(`Account data/${name}`, body, modified);
	const entries = [
		fileEntry('Read me.txt', README, modified),
		add('account.json', JSON.stringify(account, null, 2)),
		add(
			'albums.csv',
			csv([
				['Album', 'Status', 'Shoot date', 'Photos', 'Bytes', 'Access', 'Categories', 'Created'],
				...account.albums.map((a) => [
					a.title,
					a.status,
					a.shootDate ?? '',
					String(a.photoCount),
					String(a.totalBytes),
					a.accessMode,
					a.categories.join(', '),
					iso(a.createdAt)
				])
			])
		),
		add(
			'photos.csv',
			csv([
				['Album', 'Folder', 'Filename', 'Width', 'Height', 'Bytes', 'Taken', 'Uploaded'],
				...rows.photos.map((p) => [
					albumTitle.get(p.albumId) ?? '',
					folderOf(p.folderId),
					p.filename,
					String(p.width),
					String(p.height),
					String(p.originalBytes),
					iso(p.takenAt),
					iso(p.createdAt)
				])
			])
		),
		add(
			'favourites.csv',
			csv([
				['Album', 'Client', 'Email', 'Filename', 'Folder', 'Picked'],
				...rows.favourites.map((f) => [
					albumTitle.get(f.albumId) ?? '',
					f.name ?? '',
					f.email ?? '',
					photoById.get(f.photoId)?.filename ?? '',
					folderOf(photoById.get(f.photoId)?.folderId ?? null),
					iso(f.pickedAt)
				])
			])
		),
		add(
			'orders.csv',
			csv([
				[
					'Order',
					'Placed',
					'Status',
					'Payment',
					'Album',
					'Buyer',
					'Email',
					'Downloads',
					'Prints',
					'Postage (GBP)',
					'Total (GBP)',
					'Refunded (GBP)'
				],
				...orders.map((o) => [
					String(o.number),
					iso(o.createdAt),
					o.status,
					o.payment,
					o.albumTitle,
					o.buyerName,
					o.buyerEmail,
					o.items.map((i) => (i.kind === 'album' ? 'Whole album' : (i.filename ?? ''))).join('; '),
					o.prints.map((p) => `${p.quantity} x ${p.productName}: ${p.filename}`).join('; '),
					pounds(o.postagePence),
					pounds(o.totalPence),
					pounds(o.refundedPence)
				])
			])
		)
	];

	// Small files (500 KB at most each), so they are read whole.
	const taken = new Set<string>();
	const branding = [
		{ key: me.logoKey, name: 'logo' },
		{ key: me.iconKey, name: 'browser-icon' },
		...fonts.map((f) => ({ key: f.objectKey, name: folderName(f.name) }))
	];
	for (const { key, name } of branding) {
		const body = key ? await storage.read(key) : null;
		if (!key || !body) continue;
		entries.push(add(`Branding/${unique(name + key.slice(key.lastIndexOf('.')), taken)}`, body));
	}
	return { entries, slug: me.slug };
}

async function limited(event: Event) {
	const limit = await checkLimit('accountExport', { account: event.locals.photographerId! });
	return limit.allowed ? null : tooManyRequests(limit);
}

/** Oldest first, so a new album is added to the end. */
const oldestFirst = (albums: Album[]) =>
	[...albums].sort((a, b) => +a.createdAt - +b.createdAt || a.id.localeCompare(b.id));

/** The whole account, its records only, or its print JPEGs. */
export async function exportAccount(event: Event, kind: ExportKind, { head = false } = {}) {
	const refused = await limited(event);
	if (refused) return refused;
	const data = forPhotographer(event.locals.photographerId!);
	const [listed, rows] = await Promise.all([data.albums.list(), data.accountExport.rows()]);
	const albums = oldestFirst(listed);
	// Photos of an album Delightbox took down are not handed out again.
	const open = albums.filter((a) => !a.takenDownAt);
	const names = albumFolders(open);

	if (kind === 'prints') {
		const entries = printJpegs(rows, open, names);
		if (!entries.length) return apiError(404, 'no_print_jpegs');
		return zipResponse(event, {
			entries,
			filename: 'print-jpegs.zip',
			label: `print JPEGs of ${event.locals.photographerId}`,
			head
		});
	}
	const { entries, slug } = await dataEntries(data, albums, rows);
	if (kind === 'everything')
		for (const a of open)
			for (const e of originals(rows, a.id, `Albums/${names.get(a.id)}/`)) entries.push(e);
	return zipResponse(event, {
		entries,
		filename: `delightbox-${slug}${kind === 'data' ? '-data' : ''}.zip`,
		label: `export of ${event.locals.photographerId}`,
		head
	});
}

/** One album's originals for its photographer, whatever its download setting. */
export async function exportAlbum(event: Event, albumId: string, { head = false } = {}) {
	const data = forPhotographer(event.locals.photographerId!);
	const album = await data.albums.get(albumId); // not theirs: NotFoundError
	if (album.takenDownAt) return apiError(403, 'taken_down');
	const refused = await limited(event);
	if (refused) return refused;
	const [folders, photos] = await Promise.all([
		data.folders.list(albumId),
		data.photos.list(albumId)
	]);
	if (!photos.length) return apiError(404, 'no_photos');
	return zipResponse(event, {
		entries: zipEntries(
			inAlbumOrder(
				photos,
				folders.map((f) => f.id)
			),
			folders
		),
		filename: `${slugify(album.title, 80, 'album')}.zip`,
		label: `export of album ${albumId}`,
		head
	});
}
