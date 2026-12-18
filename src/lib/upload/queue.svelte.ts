import type { MetadataKind } from '#lib/metadata/kinds.ts';
import { UPLOAD_BLOCK_CODES } from '../billing.ts';
import { AbortedError, apiCall, HttpError, put, withRetries } from './http.ts';
import { ZipError } from '../import/zip.ts';
import { prepare, UnsupportedFileError, type Prepared } from './prepare.ts';

// The upload queue on the album page, and for imports (each file with its own album and
// folder). Files are prepared and registered one at a time, in the
// order they were added, so they keep that order in the album. They are then sent three at a
// time; a large original goes up in parts, three at a time. A dropped connection is retried;
// anything else stops that file with a message, and Retry carries on from where storage says
// it got to.

const FILES_AT_ONCE = 3;
const PARTS_AT_ONCE = 3;
const LINKS_PER_REQUEST = 20;

export type UploadStatus =
	| 'waiting'
	| 'preparing'
	| 'queued'
	| 'uploading'
	| 'finishing'
	| 'done'
	| 'skipped'
	| 'paused'
	| 'failed';

type Start = { upload: Instructions };
type Instructions = {
	photoId: string;
	/** Null when no preview is sent (a file shown as a tile). */
	preview: { url: string; contentType: string } | null;
	thumb: { url: string; contentType: string } | null;
	original:
		| { url: string; contentType: string; multipart?: undefined }
		| { multipart: true; partBytes: number; partCount: number; uploadedParts: number[] };
};

let nextId = 0;

/**
 * Where a file goes. The album page sends everything to its album and the folder chosen
 * there; an import (owner, 18 Dec 2026) gives each file its own album and folder.
 */
/** A file that is opened only when its turn comes: one inside a zip (owner, 18 Dec 2026). */
export type FileSource = {
	name: string;
	size: number;
	lastModified: number;
	open: () => Promise<Blob>;
};

export type UploadTarget = {
	albumId: string;
	folderId: string | null;
	/** The kinds of metadata that album removes from files. */
	metadataRemove: readonly MetadataKind[];
};

export class UploadItem {
	readonly id = ++nextId;
	status = $state<UploadStatus>('waiting');
	/** Bytes sent so far, and in all (original, preview and thumbnail). */
	sent = $state(0);
	total = $state(0);
	message = $state('');
	/** About the metadata choice, when it could not all be applied to this file. */
	note = $state('');
	/** False when trying again cannot help (an unreadable JPEG, rejected by the server). */
	canRetry = $state(true);
	prepared: Prepared | null = null;
	/** Where to send the files; cleared on pause so resuming asks storage what arrived. */
	upload: Instructions | null = null;
	photoId: string | null = null;
	controller: AbortController | null = null;

	readonly name: string;
	constructor(
		private readonly source: File | FileSource,
		/** Set for imports; otherwise the queue's album and its chosen folder. */
		readonly target: UploadTarget | null = null
	) {
		this.name = source.name;
		this.total = source.size;
	}
	/** The file itself. One from a zip is unpacked now, when its turn comes. */
	async file(): Promise<File> {
		const s = this.source;
		if (s instanceof File) return s;
		return new File([await s.open()], s.name, { lastModified: s.lastModified });
	}
	get active() {
		return (
			this.status === 'preparing' || this.status === 'uploading' || this.status === 'finishing'
		);
	}
}

export type QueueOptions = {
	/** The album page's album. Imports leave these out and give each file a target. */
	albumId?: string;
	/** The kinds of metadata the album removes from files (17 Dec 2026). */
	metadataRemove?: () => readonly MetadataKind[];
	folderId?: () => string | null;
	/** Called after each photo goes live (to refresh the page's photo list). */
	onUploaded: (item: UploadItem) => void;
};

export class UploadQueue {
	items = $state<UploadItem[]>([]);
	/** Why the server refused new uploads (step 23), until the photographer retries. */
	blocked = $state<string | null>(null);
	private preparing = false;

	constructor(private options: QueueOptions) {}

	readonly counts = $derived.by(() => {
		const by = (s: UploadStatus) => this.items.filter((i) => i.status === s).length;
		return {
			total: this.items.length,
			done: by('done'),
			skipped: by('skipped'),
			failed: by('failed'),
			paused: by('paused'),
			busy: this.items.filter((i) => i.active || i.status === 'waiting' || i.status === 'queued')
				.length
		};
	});

	readonly bytes = $derived.by(() => {
		const live = this.items.filter((i) => i.status !== 'skipped' && i.status !== 'failed');
		return {
			sent: live.reduce((n, i) => n + i.sent, 0),
			total: live.reduce((n, i) => n + i.total, 0)
		};
	});

	add(files: Iterable<File>) {
		for (const file of files) this.items.push(new UploadItem(file));
		this.pump();
	}

	/** An import's files, each with its own album and folder. */
	addTargeted(files: Iterable<{ file: File | FileSource; target: UploadTarget }>) {
		for (const { file, target } of files) this.items.push(new UploadItem(file, target));
		this.pump();
	}

	/** Where a file goes: its own target, or the album page's album and chosen folder. */
	private targetOf(item: UploadItem): UploadTarget {
		if (item.target) return item.target;
		const { albumId, folderId, metadataRemove } = this.options;
		if (!albumId) throw new Error('This upload has no album');
		return {
			albumId,
			folderId: folderId?.() ?? null,
			metadataRemove: metadataRemove?.() ?? []
		};
	}

	pause(item: UploadItem) {
		if (item.status === 'waiting' || item.status === 'queued') {
			item.status = 'paused';
			item.upload = null;
		} else if (item.active) {
			item.status = 'paused';
			item.upload = null;
			item.controller?.abort();
		}
		this.pump();
	}

	resume(item: UploadItem) {
		this.blocked = null;
		if (item.status === 'paused' || item.status === 'failed') {
			item.status = 'waiting';
			item.message = '';
			this.pump();
		}
	}

	pauseAll() {
		for (const item of this.items) this.pause(item);
	}
	resumeAll() {
		for (const item of this.items) if (item.status === 'paused') this.resume(item);
	}
	retryFailed() {
		for (const item of this.items) if (item.status === 'failed' && item.canRetry) this.resume(item);
	}

	/** Stops an upload and removes what arrived. */
	async cancel(item: UploadItem) {
		item.controller?.abort();
		this.items = this.items.filter((i) => i !== item);
		if (item.photoId && item.status !== 'done') {
			await apiCall('DELETE', this.url(item, `/uploads/${item.photoId}`)).catch(() => undefined);
		}
		this.pump();
	}

	clearFinished() {
		this.items = this.items.filter((i) => i.status !== 'done' && i.status !== 'skipped');
	}

	private url(item: UploadItem, path = '') {
		return `/api/v1/albums/${item.target?.albumId ?? this.options.albumId}${path}`;
	}

	private pump() {
		// One file prepared at a time, in order, at most a few ahead of the sending.
		if (!this.preparing) {
			const ahead = this.items.filter((i) => i.status === 'queued').length;
			const next = this.items.find((i) => i.status === 'waiting');
			if (next && ahead < FILES_AT_ONCE) void this.prepareAndRegister(next);
		}
		let sending = this.items.filter(
			(i) => i.status === 'uploading' || i.status === 'finishing'
		).length;
		for (const item of this.items) {
			if (sending >= FILES_AT_ONCE) break;
			if (item.status !== 'queued') continue;
			sending++;
			void this.send(item);
		}
	}

	/** Removes location data, makes the preview and thumbnail, and registers the upload. */
	private async prepareAndRegister(item: UploadItem) {
		this.preparing = true;
		const controller = new AbortController();
		item.controller = controller;
		const { signal } = controller;
		try {
			item.status = 'preparing';
			const target = this.targetOf(item);
			item.prepared ??= await prepare(await item.file(), target.metadataRemove);
			const p = item.prepared;
			item.note = [p.metadataNote, p.previewNote].filter(Boolean).join(' ');
			item.total = p.original.size + (p.preview?.size ?? 0) + (p.thumb?.size ?? 0);
			if (signal.aborted) throw new AbortedError();
			const { upload } = await withRetries(
				() =>
					apiCall<Start>(
						'POST',
						this.url(item, '/uploads'),
						{
							filename: p.filename,
							fingerprint: p.fingerprint,
							originalBytes: p.original.size,
							contentType: p.contentType,
							hasPreview: p.preview !== null,
							previewBytes: p.preview?.size ?? 0,
							thumbBytes: p.thumb?.size ?? 0,
							width: p.width,
							height: p.height,
							takenAt: p.takenAt,
							metadataRemoved: p.metadataRemoved,
							folderId: target.folderId
						},
						signal
					),
				signal
			);
			if (signal.aborted) throw new AbortedError();
			item.photoId = upload.photoId;
			item.upload = upload;
			item.status = 'queued';
		} catch (error) {
			this.failed(item, error, signal);
		} finally {
			if (item.controller === controller) item.controller = null;
			this.preparing = false;
			this.pump();
		}
	}

	/** Sends the three files and asks the server to check them. */
	private async send(item: UploadItem) {
		const p = item.prepared;
		const upload = item.upload;
		if (!p || !upload) {
			item.status = 'waiting';
			return this.pump();
		}
		const controller = new AbortController();
		item.controller = controller;
		const { signal } = controller;
		try {
			item.status = 'uploading';
			item.sent = 0;
			// Plain bookkeeping inside one send; item.sent is the reactive value.
			// eslint-disable-next-line svelte/prefer-svelte-reactivity
			const progress = new Map<string, number>();
			let base = 0;
			const update = () => {
				item.sent = base + [...progress.values()].reduce((a, b) => a + b, 0);
			};
			const report = (key: string) => (sent: number) => {
				progress.set(key, sent);
				update();
			};
			const finished = (key: string, bytes: number) => {
				progress.delete(key);
				base += bytes;
				update();
			};

			for (const [key, blob, link] of [
				['preview', p.preview, upload.preview],
				['thumb', p.thumb, upload.thumb]
			] as const) {
				if (!blob || !link) continue;
				await withRetries(
					() =>
						put(link.url, blob, { contentType: link.contentType, signal, onProgress: report(key) }),
					signal
				);
				finished(key, blob.size);
			}

			const original = upload.original;
			if (!original.multipart) {
				await withRetries(
					() =>
						put(original.url, p.original, {
							contentType: original.contentType,
							signal,
							onProgress: report('original')
						}),
					signal
				);
				finished('original', p.original.size);
			} else {
				const { partBytes, partCount } = original;
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not displayed
				const done = new Set(original.uploadedParts);
				for (const n of done) base += Math.min(partBytes, p.original.size - (n - 1) * partBytes);
				update();
				const todo = Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !done.has(n));
				for (let i = 0; i < todo.length; i += LINKS_PER_REQUEST) {
					const batch = todo.slice(i, i + LINKS_PER_REQUEST);
					const { parts } = await withRetries(
						() =>
							apiCall<{ parts: { partNumber: number; url: string }[] }>(
								'POST',
								this.url(item, `/uploads/${upload.photoId}/parts`),
								{ partNumbers: batch },
								signal
							),
						signal
					);
					await runLimited(parts, PARTS_AT_ONCE, async ({ partNumber, url }) => {
						const blob = p.original.slice((partNumber - 1) * partBytes, partNumber * partBytes);
						const key = `part-${partNumber}`;
						await withRetries(() => put(url, blob, { signal, onProgress: report(key) }), signal);
						finished(key, blob.size);
					});
				}
			}

			item.status = 'finishing';
			await withRetries(
				() => apiCall('POST', this.url(item, `/uploads/${upload.photoId}/complete`), {}, signal),
				signal
			);
			item.status = 'done';
			item.sent = item.total;
			item.prepared = null; // free the copies
			item.upload = null;
			this.options.onUploaded(item);
		} catch (error) {
			this.failed(item, error, signal);
		} finally {
			if (item.controller === controller) item.controller = null;
			this.pump();
		}
	}

	private failed(item: UploadItem, error: unknown, signal: AbortSignal) {
		item.upload = null;
		if (error instanceof AbortedError || signal.aborted) {
			// Paused (status already set) or cancelled (item removed).
		} else if (
			error instanceof HttpError &&
			(UPLOAD_BLOCK_CODES as readonly string[]).includes(String(error.body.error))
		) {
			// Spending cap, no card, or an unpaid bill (step 23): the same answer for every file,
			// so the rest wait rather than fail one by one. Retry once it is sorted out.
			item.status = 'failed';
			item.message = 'Paused: see billing';
			this.blocked = error.body.message ?? 'New uploads are paused.';
			for (const other of this.items)
				if (other.status === 'waiting' || other.status === 'queued') {
					other.status = 'paused';
					other.upload = null;
				}
		} else if (error instanceof HttpError && error.body.error === 'duplicate') {
			item.status = 'skipped';
			item.message = 'Already in this album';
			item.prepared = null;
		} else {
			item.status = 'failed';
			item.message = failureMessage(error);
			if (
				error instanceof UnsupportedFileError ||
				error instanceof ZipError ||
				(error instanceof HttpError && error.body.error === 'rejected_file')
			) {
				item.canRetry = false;
				item.photoId = null;
				item.prepared = null;
			}
		}
	}
}

function failureMessage(error: unknown) {
	if (error instanceof UnsupportedFileError) return error.message;
	// A file inside a damaged zip (owner, 18 Dec 2026).
	if (error instanceof ZipError) return error.message;
	if (error instanceof HttpError) {
		if (error.status === 0) return 'Connection lost. Retry when you are back online.';
		if (error.body.error === 'incomplete_upload')
			return 'Part of the file did not arrive. Retry to send it.';
		if (error.body.error === 'too_many_uploads')
			return error.body.message ?? 'Too many uploads at once.';
		if (error.body.error === 'not_found') return 'The album was deleted.';
		if (error.body.message) return error.body.message;
		return `Upload failed (error ${error.status}). Retry, or try again later.`;
	}
	return 'Upload failed. Retry, or try again later.';
}

async function runLimited<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) await task(items[next++]);
	});
	await Promise.all(workers);
}
