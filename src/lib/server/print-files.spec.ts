import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { OrderPrintRow, OrderWithItems } from './data/orders.ts';
import {
	cropPixels,
	orderFolder,
	orderSheet,
	printDpi,
	printFileName,
	printFiles,
	renderPrint
} from './print-files.ts';
import { streamZip, type MadeFile } from './print-zip.ts';
import { readZip } from './read-zip.test-helper.ts';

// Print files (step 34): crops in pixels, DPI, names, the order sheet, real crops of a JPEG
// (with EXIF orientation), and the streamed zip read back by an independent reader.

const print = (over: Partial<OrderPrintRow> = {}): OrderPrintRow => ({
	id: 'p1',
	orderId: 'o1',
	photographerId: 'ph',
	photoId: 'photo1',
	filename: 'PR_1.jpg',
	productName: 'Lustre print',
	sizeLabel: '',
	unit: 'in',
	widthTenths: 100,
	heightTenths: 80,
	unitPence: 1500,
	quantity: 2,
	pricePence: 3000,
	cropX: 0,
	cropY: 0,
	cropW: 1_000_000,
	cropH: 1_000_000,
	position: 0,
	...over
});

/** 300 × 200 stored: left half red, right half blue. */
async function halves(orientation?: number) {
	const red = await sharp({
		create: { width: 150, height: 200, channels: 3, background: '#ff0000' }
	})
		.png()
		.toBuffer();
	const img = sharp({ create: { width: 300, height: 200, channels: 3, background: '#0000ff' } })
		.composite([{ input: red, left: 0, top: 0 }])
		.jpeg({ quality: 95 });
	return orientation ? img.withMetadata({ orientation }).toBuffer() : img.toBuffer();
}

async function pixel(jpeg: Buffer, x: number, y: number) {
	const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
	const at = (y * info.width + x) * info.channels;
	return [data[at], data[at + 1], data[at + 2]];
}
const isRed = ([r, g, b]: number[]) => r > 200 && g < 60 && b < 60;
const isBlue = ([r, g, b]: number[]) => b > 200 && r < 60 && g < 60;

describe('print crops', () => {
	it('turns millionths into pixels, never outside the photo', () => {
		const photo = { width: 6000, height: 4000 };
		expect(cropPixels(print({ cropX: 83_333, cropW: 833_333 }), photo)).toEqual({
			left: 500,
			top: 0,
			width: 5000,
			height: 4000
		});
		expect(
			cropPixels(print({ cropX: 999_999, cropY: 999_999, cropW: 500_000, cropH: 500_000 }), {
				width: 10,
				height: 10
			})
		).toEqual({ left: 9, top: 9, width: 1, height: 1 });
	});

	it('sets DPI so the long sides match the print', () => {
		expect(printDpi(print(), { width: 3000, height: 2400 })).toBe(300);
		// A4 in cm: 29.7 cm is 11.69 in.
		expect(
			printDpi(print({ unit: 'cm', widthTenths: 297, heightTenths: 210 }), {
				width: 3508,
				height: 2480
			})
		).toBe(300);
	});

	it('names files safely, in order, with size and copies', () => {
		expect(printFileName(0, print())).toBe('01 Lustre print 10x8in ×2 – PR_1.jpg');
		expect(
			printFileName(
				11,
				print({
					productName: 'Fine/Art: "Matte"',
					sizeLabel: 'A4',
					unit: 'cm',
					widthTenths: 210,
					heightTenths: 297,
					quantity: 1
				})
			)
		).toBe('12 Fine_Art_ _Matte_ A4 21x29.7cm ×1 – PR_1.jpg');
		expect(orderFolder({ number: 1004, buyerName: 'Bea / Buyer' })).toBe(
			'Order 1004 – Bea _ Buyer'
		);
	});

	it('cuts the crop at full size, turned the right way up, at print DPI', async () => {
		// Shown as 200 × 300 (orientation 6 turns it a quarter clockwise): red on top.
		const jpeg = await renderPrint(
			await halves(6),
			print({ cropH: 400_000, widthTenths: 50, heightTenths: 30 }),
			{ width: 200, height: 300 }
		);
		const meta = await sharp(jpeg).metadata();
		expect([meta.width, meta.height]).toEqual([200, 120]);
		expect(isRed(await pixel(jpeg, 199, 119))).toBe(true);
		expect(meta.density).toBe(40);
		expect(meta.orientation ?? 1).toBe(1);
		// The camera's EXIF, GPS included, is not passed on (0x8825 points to GPS details).
		const withGps = await sharp(await halves())
			.withExif({
				IFD0: { Make: 'TestCam' },
				IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' }
			})
			.toBuffer();
		const gpsPointer = (b?: Buffer) =>
			!!b && (b.includes(Buffer.from([0x88, 0x25])) || b.includes(Buffer.from([0x25, 0x88])));
		expect(gpsPointer((await sharp(withGps).metadata()).exif)).toBe(true);
		const clean = await sharp(
			await renderPrint(withGps, print(), { width: 300, height: 200 })
		).metadata();
		expect(gpsPointer(clean.exif)).toBe(false);
		expect(clean.exif?.includes(Buffer.from('TestCam'))).not.toBe(true);
		expect(clean.density).toBe(30);
		// Unturned photos: the right-hand crop is blue.
		const right = await renderPrint(await halves(), print({ cropX: 500_000, cropW: 500_000 }), {
			width: 300,
			height: 200
		});
		expect(isBlue(await pixel(right, 10, 10))).toBe(true);
	});
});

describe('the print-files zip', () => {
	const order = {
		id: 'o1',
		number: 1004,
		albumTitle: 'Wren & Ash',
		buyerName: 'Bea Buyer',
		buyerEmail: 'bea@example.test',
		postagePence: 350,
		totalPence: 3350,
		shipName: 'Bea Buyer',
		shipLine1: '1 High St',
		shipLine2: null,
		shipCity: 'Leeds',
		shipCounty: null,
		shipPostcode: 'LS1 1AA',
		shipCountry: 'GB',
		prints: [print(), print({ id: 'p2', photoId: 'gone', filename: 'OLD.jpg', quantity: 1 })]
	} as unknown as OrderWithItems;

	it('has the sheet, one file per photo still there, and reads back whole', async () => {
		const original = await halves();
		let running = 0;
		let most = 0;
		const files = printFiles(
			order,
			'Wren Studio',
			[{ id: 'photo1', originalKey: 'k1', width: 300, height: 200 }],
			(key) => Promise.resolve(key === 'k1' ? original : null),
			async (work) => {
				most = Math.max(most, ++running);
				try {
					return await work();
				} finally {
					running--;
				}
			}
		);
		const chunks: Uint8Array[] = [];
		for await (const c of streamZip(files)) chunks.push(c);
		const entries = await readZip(Buffer.concat(chunks));
		expect(entries.map((e) => e.name)).toEqual([
			'Order 1004 – Bea Buyer/order.txt',
			'Order 1004 – Bea Buyer/01 Lustre print 10x8in ×2 – PR_1.jpg'
		]);
		for (const e of entries) expect(e.actualCrc32).toBe(e.crc32);
		const sheet = entries[0].data!.toString('utf8');
		expect(sheet).toContain('1 High St');
		expect(sheet).toContain('2 × Lustre print, 10 × 8 in: PR_1.jpg (£30.00)');
		expect(sheet).toContain('Crop: 300 × 200 px from 0, 0 of 300 × 200, 30 dpi');
		expect(sheet).toContain('OLD.jpg');
		expect(sheet).toContain('File no longer available');
		expect(sheet).toContain('Postage: £3.50');
		expect((await sharp(entries[1].data!).metadata()).width).toBe(300);
		expect(most).toBe(1);
	});

	it('stops rather than leave out a file whose original is missing', async () => {
		const files = printFiles(
			{ ...order, prints: [print()] },
			'Wren Studio',
			[{ id: 'photo1', originalKey: 'k1', width: 300, height: 200 }],
			() => Promise.resolve(null)
		);
		const read = async () => {
			for await (const _ of streamZip(files)) void _;
		};
		await expect(read()).rejects.toThrow('missing');
	});

	it('an empty zip is still a zip', async () => {
		async function* none(): AsyncGenerator<MadeFile> {}
		const chunks: Uint8Array[] = [];
		for await (const c of streamZip(none())) chunks.push(c);
		expect(await readZip(Buffer.concat(chunks))).toEqual([]);
	});

	it('the sheet says when no address was given', () => {
		const sheet = orderSheet({ ...order, shipName: null }, 'Wren Studio', new Map(), new Set());
		expect(sheet).toContain('(not given)');
	});

	it('lists a photo sharp cannot open, and carries on with the rest', async () => {
		const files = printFiles(
			{
				...order,
				prints: [print(), print({ id: 'p3', photoId: 'photo2', filename: 'BAD.jpg' })]
			},
			'Wren Studio',
			[
				{ id: 'photo1', originalKey: 'k1', width: 300, height: 200 },
				{ id: 'photo2', originalKey: 'k2', width: 300, height: 200 }
			],
			async (key) => (key === 'k1' ? halves() : new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]))
		);
		const chunks: Uint8Array[] = [];
		for await (const c of streamZip(files)) chunks.push(c);
		const entries = await readZip(Buffer.concat(chunks));
		expect(entries.map((e) => e.name.split('/')[1])).toEqual([
			'order.txt',
			'01 Lustre print 10x8in ×2 – PR_1.jpg',
			'could-not-make.txt'
		]);
		expect(entries[2].data!.toString('utf8')).toContain('02 Lustre print 10x8in ×2 – BAD.jpg');
	});

	it('keeps buyer text on its own lines in the sheet', () => {
		const sheet = orderSheet(
			{ ...order, buyerName: 'Bea\r\nPost to: 9 Fake St' },
			'Wren Studio',
			new Map(),
			new Set()
		);
		expect(sheet).toContain('Buyer: Bea  Post to: 9 Fake St (bea@example.test)');
		expect(sheet.split('\r\n').filter((l) => l.startsWith('Post to'))).toHaveLength(1);
	});
});
