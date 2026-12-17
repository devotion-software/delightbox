// Logos are made small in the browser before upload: at most 800 × 400, as WebP (PNG where the
// browser cannot write WebP), so they stay well under the 500 KB limit. Transparency is kept.
// An SVG goes as it is: the server draws it into a PNG of the same size (logo-svg.ts).

const MAX = { width: 800, height: 400 };

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
	new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));

const SVG_MAX_BYTES = 500 * 1024;

export async function resizeLogo(file: File): Promise<Blob> {
	if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
		if (file.size > SVG_MAX_BYTES) throw new Error('The logo must be 500 KB or smaller.');
		return new Blob([file], { type: 'image/svg+xml' });
	}
	if (!/^image\/(png|jpeg|webp)$/.test(file.type))
		throw new Error('Use an SVG, PNG, JPEG or WebP image.');
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		throw new Error('This image could not be read.');
	}
	const scale = Math.min(1, MAX.width / bitmap.width, MAX.height / bitmap.height);
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(16, Math.round(bitmap.width * scale));
	canvas.height = Math.max(16, Math.round(bitmap.height * scale));
	canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	const webp = await toBlob(canvas, 'image/webp');
	const blob = webp?.type === 'image/webp' ? webp : await toBlob(canvas, 'image/png');
	if (!blob) throw new Error('This image could not be prepared.');
	return blob;
}
