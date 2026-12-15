import sharp from 'sharp';
import {
	ConflictError,
	forPhotographer,
	InvalidInputError,
	MAX_WATERMARKS,
	type PhotographerData,
	type WatermarkChange,
	type WatermarkInput,
	type WatermarkRow
} from './data/index.ts';
import { fontRefSchema } from '../design/schema.ts';
import { randomString } from './ids.ts';
import { storage } from './storage/index.ts';
import { isLibraryFont, libraryFontFiles } from './watermark-fonts.ts';
import {
	missingCharacters,
	openFonts,
	watermarkedCopies,
	type MarkAssets,
	type MarkSettings
} from './watermark-render.ts';

// Watermarks around the data layer (step 19): the files a watermark draws with (fonts, its
// copy of the logo), the copies the background task makes, and the sample on the Branding
// page. Every lookup starts from a photographer ID (rule 1).

const NO_LOGO = 'Upload a logo on the Branding page first';

/** Uploaded fonts read from storage, by key (keys are never reused). */
const uploadedFonts = new Map<string, Uint8Array>();
const MAX_CACHED_FONTS = 20;

async function fontFiles(photographerId: string, font: string): Promise<Uint8Array[]> {
	if (isLibraryFont(font)) return libraryFontFiles(font);
	const [row] = await forPhotographer(photographerId).fonts.forRefs([font]);
	if (!row) throw new InvalidInputError('Unknown font');
	let bytes = uploadedFonts.get(row.objectKey);
	if (!bytes) {
		const read = await storage.read(row.objectKey);
		if (!read) throw new Error(`Font file ${row.objectKey} is missing`);
		bytes = read;
		if (uploadedFonts.size >= MAX_CACHED_FONTS) uploadedFonts.clear();
		uploadedFonts.set(row.objectKey, bytes);
	}
	return [bytes];
}

type Drawable = Pick<
	WatermarkRow,
	'kind' | 'text' | 'font' | 'colour' | 'logoKey' | 'position' | 'size' | 'opacity'
>;

export function settingsOf(w: Drawable): MarkSettings {
	const common = { position: w.position, size: w.size, opacity: w.opacity };
	return w.kind === 'text'
		? { kind: 'text', text: w.text ?? '', colour: w.colour ?? '#ffffff', ...common }
		: { kind: 'logo', ...common };
}

export async function assetsOf(photographerId: string, w: Drawable): Promise<MarkAssets> {
	if (w.kind === 'text') return { fonts: await fontFiles(photographerId, w.font ?? 'Inter') };
	if (!w.logoKey) throw new Error('A logo watermark without a logo');
	const logo = await storage.read(w.logoKey);
	if (!logo) throw new Error(`Logo ${w.logoKey} is missing`);
	return { logo };
}

/** Refuses text the font cannot draw, naming the characters. */
export async function checkText(photographerId: string, font: string, text: string) {
	const missing = missingCharacters(openFonts(await fontFiles(photographerId, font)), text);
	if (missing.length) {
		const message = `This font has no ${missing.map((c) => `"${c}"`).join(', ')}`;
		throw new InvalidInputError(message, [{ path: ['text'], message }]);
	}
}

/**
 * Copies the photographer's current Branding logo for a watermark, so a new logo later does
 * not change albums already watermarked. Not served publicly (only logo- and font- files are).
 */
export async function copyLogo(photographerId: string) {
	const me = await forPhotographer(photographerId).photographer.get();
	if (!me.logoKey) throw new InvalidInputError(NO_LOGO, [{ path: [], message: NO_LOGO }]);
	const ext = me.logoKey.split('.').pop();
	const key = `${photographerId}/brand/watermark-${randomString(16)}.${ext}`;
	await storage.copy(me.logoKey, key);
	return key;
}

/** The watermark's current version and the copies it makes of one clean preview. */
export async function makeCopies(photographerId: string, watermarkId: string, preview: Uint8Array) {
	const w = await forPhotographer(photographerId).watermarks.get(watermarkId);
	const copies = await watermarkedCopies(preview, settingsOf(w), await assetsOf(photographerId, w));
	return { version: w.version, ...copies };
}

/** A stand-in photo for samples: soft light and shade, so a mark shows as it would. */
let samplePhoto: Promise<Buffer> | null = null;
function sample() {
	samplePhoto ??= sharp(
		Buffer.from(
			`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
				<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
					<stop offset="0" stop-color="#c9b8a3"/><stop offset="0.55" stop-color="#7d8a87"/>
					<stop offset="1" stop-color="#2f3a40"/></linearGradient></defs>
				<rect width="1200" height="800" fill="url(#g)"/>
				<circle cx="840" cy="260" r="90" fill="#efe3cf" opacity="0.8"/>
			</svg>`
		)
	)
		.jpeg({ quality: 90 })
		.toBuffer();
	return samplePhoto;
}

/**
 * The sample photo with unsaved settings, for the Branding page. A logo sample uses the
 * watermark's own logo copy when editing one, or else the current Branding logo.
 */
export async function sampleImage(
	photographerId: string,
	input: Drawable & { watermarkId?: string }
) {
	let drawable: Drawable = input;
	if (input.kind === 'logo') {
		const logoKey = input.watermarkId
			? (await forPhotographer(photographerId).watermarks.get(input.watermarkId)).logoKey
			: (await forPhotographer(photographerId).photographer.get()).logoKey;
		if (!logoKey) throw new InvalidInputError(NO_LOGO, [{ path: [], message: NO_LOGO }]);
		drawable = { ...input, logoKey };
	} else {
		if (!input.text?.trim())
			throw new InvalidInputError('Type the watermark text', [
				{ path: ['text'], message: 'Type the watermark text' }
			]);
		await checkText(photographerId, input.font ?? 'Inter', input.text);
	}
	const copies = await watermarkedCopies(
		await sample(),
		settingsOf(drawable),
		await assetsOf(photographerId, drawable)
	);
	return copies.preview;
}

/** A watermark as the API and the Branding page show it. */
export function watermarkView(w: WatermarkRow, albumCount = 0) {
	return {
		id: w.id,
		name: w.name,
		kind: w.kind,
		text: w.text,
		font: w.font,
		colour: w.colour,
		position: w.position,
		size: w.size,
		opacity: w.opacity,
		/** Changes with every edit; copies made with an older one are made again. */
		version: w.version,
		albumCount
	};
}

type CreateBody =
	| (Omit<Extract<WatermarkInput, { kind: 'text' }>, 'position'> & { position: string })
	| { kind: 'logo'; name: string; position: string; size: number; opacity: number };

/**
 * Makes a watermark: text is checked against its font; a logo watermark gets its own copy of
 * the Branding logo, so a new logo later leaves albums already marked as they are.
 */
export async function createWatermark(photographerId: string, body: CreateBody) {
	const data = forPhotographer(photographerId);
	if ((await data.watermarks.list()).length >= MAX_WATERMARKS)
		throw new ConflictError('watermark_limit', `You can keep up to ${MAX_WATERMARKS} watermarks.`);
	if (body.kind === 'text') {
		await checkTextInput(photographerId, body.font, body.text);
		return data.watermarks.create(body as WatermarkInput);
	}
	const logoKey = await copyLogo(photographerId);
	try {
		return await data.watermarks.create({ ...body, logoKey } as WatermarkInput);
	} catch (error) {
		await storage.remove([logoKey]).catch(() => undefined);
		throw error;
	}
}

/** Edits a watermark; `newLogo` replaces its logo copy with the current Branding logo. */
export async function updateWatermark(
	photographerId: string,
	id: string,
	body: Omit<WatermarkChange, 'logoKey' | 'position'> & { position?: string; newLogo?: true }
) {
	const data = forPhotographer(photographerId);
	const current = await data.watermarks.get(id);
	const { newLogo, ...change } = body;
	if (current.kind === 'text' && (change.text !== undefined || change.font !== undefined))
		await checkTextInput(
			photographerId,
			change.font ?? current.font ?? 'Inter',
			change.text ?? current.text ?? ''
		);
	if (!newLogo || current.kind !== 'logo') {
		if (newLogo) throw new InvalidInputError('A text watermark has no logo');
		return data.watermarks.update(id, change as WatermarkChange);
	}
	const logoKey = await copyLogo(photographerId);
	try {
		return await data.watermarks.update(id, { ...change, logoKey } as WatermarkChange);
	} catch (error) {
		await storage.remove([logoKey]).catch(() => undefined);
		throw error;
	}
}

/** checkText after the font reference itself is valid (the data layer says why if not). */
async function checkTextInput(photographerId: string, font: string, text: string) {
	if (!fontRefSchema.safeParse(font).success) return;
	await checkText(photographerId, font, text.trim());
}

/**
 * How many of a watermarked album's photos have copies made with its current watermark, or
 * null when it has none. The album page shows "Watermarking 120 of 500" until done.
 */
export async function watermarkProgress(
	data: PhotographerData,
	album: { id: string; watermarkId: string | null }
) {
	if (!album.watermarkId) return null;
	const { version } = await data.watermarks.get(album.watermarkId);
	return data.photos.watermarkProgress(album.id, version);
}
