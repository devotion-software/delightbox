import {
	AbortMultipartUploadCommand,
	CompleteMultipartUploadCommand,
	CopyObjectCommand,
	CreateMultipartUploadCommand,
	DeleteObjectsCommand,
	GetObjectCommand,
	HeadObjectCommand,
	ListPartsCommand,
	NoSuchUpload,
	NotFound,
	PutObjectCommand,
	S3Client,
	UploadPartCommand,
	UploadPartCopyCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// The private photo bucket (CLAUDE.md rule 2): nothing in it is public. Browsers reach files
// only through presigned links that this module issues after the caller's access check.

export type StorageConfig = {
	endpoint: string;
	region: string;
	accessKeyId: string;
	secretAccessKey: string;
	bucket: string;
	/** Nightly copies of originals (step 8b). */
	backupBucket: string;
	/**
	 * Files larger than this are copied to the backup bucket in parts of this size. A single
	 * copy request is limited to 5 GiB (R2 and S3). Lowered in tests.
	 */
	copyPartBytes?: number;
};

/** Default part size for copying large files: 1 GiB, so a 100 GB file is about 94 parts. */
export const COPY_PART_BYTES = 1024 * 1024 * 1024;

/** How long an upload link works. Long enough for a slow part on a poor connection. */
export const UPLOAD_LINK_SECONDS = 60 * 60;
/** How long a download link works: enough to start the download, which then runs to the end. */
export const DOWNLOAD_LINK_SECONDS = 15 * 60;
/**
 * Viewing links are signed as if made at the start of the current hour and last two hours, so
 * every page load within the hour gets the same URL (browsers can reuse their cached copy) and
 * a link handed out always has at least an hour left. See photo-links.ts.
 */
export const VIEW_LINK_WINDOW_SECONDS = 60 * 60;
export const VIEW_LINK_SECONDS = 2 * VIEW_LINK_WINDOW_SECONDS;

/** The signing time and expiry shared by every viewing link made at `now`. */
export function viewLinkWindow(now: Date) {
	const windowMs = VIEW_LINK_WINDOW_SECONDS * 1000;
	const signedAt = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
	return { signedAt, expiresAt: new Date(signedAt.getTime() + VIEW_LINK_SECONDS * 1000) };
}

export type UploadedPart = { partNumber: number; etag: string };

export function createStorage(config: StorageConfig) {
	const client = new S3Client({
		endpoint: config.endpoint,
		region: config.region,
		credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
		forcePathStyle: true,
		// Newer SDKs add CRC checksums to uploads by default; presigned browser uploads cannot
		// send them, and R2 rejects the mismatch. Only when an operation requires one.
		requestChecksumCalculation: 'WHEN_REQUIRED',
		responseChecksumValidation: 'WHEN_REQUIRED'
	});
	const Bucket = config.bucket;
	const Backup = config.backupBucket;
	const copyPartBytes = config.copyPartBytes ?? COPY_PART_BYTES;
	const copySource = (key: string) => `${Bucket}/${encodeURIComponent(key).replaceAll('%2F', '/')}`;

	/** Copies a large file to the backup bucket part by part, inside storage. */
	async function copyInParts(key: string, bytes: number) {
		const started = await client.send(
			new CreateMultipartUploadCommand({ Bucket: Backup, Key: key })
		);
		const UploadId = started.UploadId;
		if (!UploadId) throw new Error('Storage returned no upload ID');
		try {
			const parts: { PartNumber: number; ETag: string }[] = [];
			for (let start = 0, n = 1; start < bytes; start += copyPartBytes, n++) {
				const end = Math.min(start + copyPartBytes, bytes) - 1;
				const res = await client.send(
					new UploadPartCopyCommand({
						Bucket: Backup,
						Key: key,
						UploadId,
						PartNumber: n,
						CopySource: copySource(key),
						CopySourceRange: `bytes=${start}-${end}`
					})
				);
				const etag = res.CopyPartResult?.ETag;
				if (!etag) throw new Error(`Copy of part ${n} of ${key} returned no result`);
				parts.push({ PartNumber: n, ETag: etag });
			}
			await client.send(
				new CompleteMultipartUploadCommand({
					Bucket: Backup,
					Key: key,
					UploadId,
					MultipartUpload: { Parts: parts }
				})
			);
		} catch (error) {
			await client
				.send(new AbortMultipartUploadCommand({ Bucket: Backup, Key: key, UploadId }))
				.catch(() => undefined);
			throw error;
		}
	}

	async function head(bucket: string, key: string) {
		try {
			const res = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
			return { bytes: res.ContentLength ?? 0, contentType: res.ContentType ?? '' };
		} catch (error) {
			if (error instanceof NotFound || (error as { name?: string }).name === 'NotFound')
				return null;
			throw error;
		}
	}

	async function removeFrom(bucket: string, keys: string[]) {
		for (let i = 0; i < keys.length; i += 1000) {
			const batch = keys.slice(i, i + 1000);
			const res = await client.send(
				new DeleteObjectsCommand({
					Bucket: bucket,
					Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true }
				})
			);
			if (res.Errors?.length) {
				throw new Error(`Could not delete ${res.Errors.length} files: ${res.Errors[0].Message}`);
			}
		}
	}

	return {
		bucket: Bucket,

		/** A link the browser PUTs one whole file to, with exactly this content type. */
		uploadLink: (key: string, contentType: string) =>
			getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), {
				expiresIn: UPLOAD_LINK_SECONDS
			}),

		/** A link to read one file, valid until viewLinkWindow(now).expiresAt. */
		viewLink: (key: string, now = new Date()) =>
			getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), {
				signingDate: viewLinkWindow(now).signedAt,
				expiresIn: VIEW_LINK_SECONDS
			}),

		/**
		 * A short-lived link that downloads one file under `disposition` (a Content-Disposition
		 * value). The response-content-disposition override works on SeaweedFS; R2 does not
		 * document it, so it is checked at deploy (docs/DEPLOY.md, DOWNLOADS_VIA_APP).
		 */
		downloadLink: (key: string, disposition: string, contentType?: string) =>
			getSignedUrl(
				client,
				new GetObjectCommand({
					Bucket,
					Key: key,
					ResponseContentDisposition: disposition,
					ResponseContentType: contentType
				}),
				{ expiresIn: DOWNLOAD_LINK_SECONDS }
			),

		async startMultipart(key: string, contentType: string) {
			const res = await client.send(
				new CreateMultipartUploadCommand({ Bucket, Key: key, ContentType: contentType })
			);
			if (!res.UploadId) throw new Error('Storage returned no upload ID');
			return res.UploadId;
		},

		partLink: (key: string, uploadId: string, partNumber: number) =>
			getSignedUrl(
				client,
				new UploadPartCommand({ Bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }),
				{ expiresIn: UPLOAD_LINK_SECONDS }
			),

		/** Parts already stored, so an interrupted upload can carry on. null: upload is gone. */
		async listParts(key: string, uploadId: string): Promise<UploadedPart[] | null> {
			const parts: UploadedPart[] = [];
			let marker: string | undefined;
			try {
				do {
					const res = await client.send(
						new ListPartsCommand({ Bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker })
					);
					for (const p of res.Parts ?? []) {
						if (p.PartNumber && p.ETag) parts.push({ partNumber: p.PartNumber, etag: p.ETag });
					}
					marker = res.IsTruncated ? res.NextPartNumberMarker : undefined;
				} while (marker);
			} catch (error) {
				if (error instanceof NoSuchUpload) return null;
				throw error;
			}
			return parts.sort((a, b) => a.partNumber - b.partNumber);
		},

		async completeMultipart(key: string, uploadId: string, parts: UploadedPart[]) {
			await client.send(
				new CompleteMultipartUploadCommand({
					Bucket,
					Key: key,
					UploadId: uploadId,
					MultipartUpload: {
						Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag }))
					}
				})
			);
		},

		async abortMultipart(key: string, uploadId: string) {
			try {
				await client.send(
					new AbortMultipartUploadCommand({ Bucket, Key: key, UploadId: uploadId })
				);
			} catch (error) {
				if (!(error instanceof NoSuchUpload)) throw error;
			}
		},

		/** Stores a small file the server already holds in memory (logos). */
		async put(key: string, body: Uint8Array, contentType: string) {
			await client.send(
				new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType })
			);
		},

		/** A whole stored file as a stream, or null if it is not there. */
		async get(key: string) {
			try {
				const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
				if (!res.Body) return null;
				return {
					body: res.Body.transformToWebStream(),
					contentType: res.ContentType ?? 'application/octet-stream',
					size: res.ContentLength ?? null,
					etag: res.ETag ?? null
				};
			} catch (error) {
				if ((error as { name?: string }).name === 'NoSuchKey') return null;
				throw error;
			}
		},

		/**
		 * A stored file from byte `start` to its end, as a stream (album zips read files one
		 * after another, and resume part-way through one). null if it is not there.
		 */
		async readFrom(key: string, start = 0) {
			try {
				const res = await client.send(
					new GetObjectCommand({ Bucket, Key: key, Range: start ? `bytes=${start}-` : undefined })
				);
				if (!res.Body) return null;
				return res.Body.transformToWebStream() as ReadableStream<Uint8Array>;
			} catch (error) {
				if ((error as { name?: string }).name === 'NoSuchKey') return null;
				throw error;
			}
		},

		/** A whole stored file in memory (previews and logos), or null if it is not there. */
		async read(key: string) {
			try {
				const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
				if (!res.Body) return null;
				return new Uint8Array(await res.Body.transformToByteArray());
			} catch (error) {
				if ((error as { name?: string }).name === 'NoSuchKey') return null;
				throw error;
			}
		},

		/** Copies a file within the photo bucket (inside storage). */
		async copy(from: string, to: string) {
			await client.send(new CopyObjectCommand({ Bucket, Key: to, CopySource: copySource(from) }));
		},

		/** Size and type of a stored file, or null if it is not there. */
		describe: (key: string) => head(Bucket, key),

		/** The first `bytes` of a file (for checking its header). */
		/** `length` bytes from `at` (fewer at the end of the file). */
		async readRange(key: string, at: number, length: number) {
			if (length <= 0) return new Uint8Array(0);
			const res = await client.send(
				new GetObjectCommand({ Bucket, Key: key, Range: `bytes=${at}-${at + length - 1}` })
			);
			if (!res.Body) throw new Error('Storage returned no body');
			return new Uint8Array(await res.Body.transformToByteArray());
		},

		async readStart(key: string, bytes: number) {
			const res = await client.send(
				new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${bytes - 1}` })
			);
			if (!res.Body) throw new Error('Storage returned no body');
			return new Uint8Array(await res.Body.transformToByteArray());
		},

		/**
		 * Deletes files from the photo bucket and their backup copies, 1000 per request (the S3
		 * limit). Missing files are not an error.
		 */
		async remove(keys: string[]) {
			await removeFrom(Bucket, keys);
			await removeFrom(Backup, keys);
		},

		/**
		 * Copies a file to the backup bucket, inside storage (it does not pass through us), and
		 * returns the copy's size. Files over the part size are copied in parts.
		 */
		async backUp(key: string) {
			const source = await head(Bucket, key);
			if (!source) throw new Error(`${key} is not in storage`);
			if (source.bytes > copyPartBytes) {
				await copyInParts(key, source.bytes);
			} else {
				const res = await client.send(
					new CopyObjectCommand({ Bucket: Backup, Key: key, CopySource: copySource(key) })
				);
				// A slow copy can answer 200 with an error in the body (SeaweedFS documents this);
				// checking the copy afterwards catches it either way.
				if (!res.CopyObjectResult) throw new Error(`Copy of ${key} returned no result`);
			}
			return (await head(Backup, key))?.bytes ?? null;
		},

		describeBackup: (key: string) => head(Backup, key),

		close: () => client.destroy()
	};
}

export type Storage = ReturnType<typeof createStorage>;
