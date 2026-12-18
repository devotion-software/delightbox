import { HeifError, readHeic, type HeicPicture } from '#lib/heic/heif.ts';

// HEIC previews where the browser cannot open HEIC itself but the computer has an HEVC
// decoder that WebCodecs can use (Chrome and Edge, and Firefox where offered; file types step
// 4, owner 18 Dec 2026: device decoders only, so no decoder is shipped and no patent licence is
// needed). Each tile is decoded as one still frame and drawn into place. Anything that fails,
// or a computer without a decoder, leaves the file as a tile, as before.

/** How long decoding may take before giving up (a 48-megapixel photo is about 200 tiles). */
const DECODE_TIMEOUT_MS = 30_000;

export type HeicCanvas = { canvas: HTMLCanvasElement; orientation: number };

/** Whether this browser could try at all (WebCodecs on a secure page). */
export const canTryHeic = () => typeof VideoDecoder !== 'undefined';

/**
 * Decodes a HEIC file's main picture onto a canvas, unturned, with the orientation to apply.
 * Throws HeifError when the file cannot be read, NoDecoderError when this computer cannot
 * decode its HEVC.
 */
export async function decodeHeic(bytes: Uint8Array): Promise<HeicCanvas> {
	if (!canTryHeic()) throw new NoDecoderError();
	const picture = readHeic(bytes);
	for (const c of picture.configs) {
		const support = await VideoDecoder.isConfigSupported(configOf(c)).catch(() => null);
		if (!support?.supported) throw new NoDecoderError();
	}
	const canvas = document.createElement('canvas');
	canvas.width = picture.width;
	canvas.height = picture.height;
	const context = canvas.getContext('2d');
	if (!context) throw new HeifError('No canvas');
	await drawTiles(picture, context);
	return { canvas, orientation: picture.orientation };
}

export class NoDecoderError extends Error {
	constructor() {
		super('This computer cannot decode HEVC here');
		this.name = 'NoDecoderError';
	}
}

const configOf = (c: HeicPicture['configs'][number]): VideoDecoderConfig => ({
	codec: c.codec,
	description: c.description,
	codedWidth: c.width,
	codedHeight: c.height,
	// Still pictures: any decoder will do, the device's included.
	hardwareAcceleration: 'no-preference',
	optimizeForLatency: true
});

/**
 * Decodes the tiles, one decoder per set of settings, drawing each frame as it comes and
 * closing it. A decoder error or the time limit stops everything and closes the decoders, so
 * none is left holding the computer's hardware decoder.
 */
async function drawTiles(picture: HeicPicture, context: CanvasRenderingContext2D) {
	const { configs, tiles, columns } = picture;
	const tileWidth = configs[tiles[0].config].width;
	const tileHeight = configs[tiles[0].config].height;
	let drawn = 0;
	let failure: Error | null = null;
	/** Wakes the loop below when it waits for room in a decoder's queue. */
	let wake = () => {};
	const fail = (error: Error) => {
		failure ??= error;
		wake();
	};

	const decoders = configs.map(
		() =>
			new VideoDecoder({
				output: (frame) => {
					// The timestamp carries the tile's place in the grid.
					const index = frame.timestamp;
					const x = (index % columns) * tileWidth;
					const y = Math.floor(index / columns) * tileHeight;
					try {
						if (!failure) context.drawImage(frame, x, y, tileWidth, tileHeight);
						drawn++;
					} finally {
						frame.close();
					}
				},
				error: (e) => fail(e)
			})
	);
	const closeAll = () => {
		for (const d of decoders) if (d.state !== 'closed') d.close();
	};
	const timer = setTimeout(() => {
		fail(new HeifError('Decoding took too long'));
		// Closing ends any flush still waiting.
		closeAll();
	}, DECODE_TIMEOUT_MS);

	try {
		decoders.forEach((d, i) => d.configure(configOf(configs[i])));
		for (const [index, tile] of tiles.entries()) {
			const decoder = decoders[tile.config];
			// Keep the queue short so a big photo does not hold every frame at once.
			while (decoder.decodeQueueSize > 8 && !failure)
				await new Promise<void>((resolve) => {
					wake = resolve;
					decoder.addEventListener('dequeue', () => resolve(), { once: true });
				});
			if (failure) break;
			decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: index, data: tile.data }));
		}
		if (!failure) await Promise.all(decoders.map((d) => d.flush()));
	} catch (error) {
		fail(error instanceof Error ? error : new HeifError('Decoding failed'));
	} finally {
		clearTimeout(timer);
		closeAll();
	}
	if (failure) throw failure as Error;
	if (drawn !== tiles.length) throw new HeifError('Some tiles did not decode');
}
