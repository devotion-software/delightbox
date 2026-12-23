// After photos are restored from the backup bucket (docs/DEPLOY.md 5.1): remakes previews and
// thumbnails that are missing from storage. Only gaps are filled; no existing file is changed.
// Plain JavaScript with production dependencies only, so it runs in the deployed container
// (Coolify → the app → Terminal):
//   node scripts/remake-previews.js --check                       what is missing, changing nothing
//   node scripts/remake-previews.js --restore                     also copy missing originals back
//   node scripts/remake-previews.js --photographer <id>           one account, or --album <id>
// Sizes and quality must match src/lib/upload/prepare.ts; scripts/remake-previews.db.test.ts
// checks them.
import {
	CopyObjectCommand,
	GetObjectCommand,
	HeadObjectCommand,
	PutObjectCommand,
	S3ServiceException
} from '@aws-sdk/client-s3';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import mysql from 'mysql2/promise';
import sharp from 'sharp';
import { storageClient } from './storage-setup.js';

export const PREVIEW_EDGE = 2560;
export const THUMB_EDGE = 800;
export const QUALITY = 0.85;
const PAGE = 200;
const AT_ONCE = 3;
/** One CopyObject can move at most 5 GB. */
const COPY_MAX_BYTES = 5_000_000_000;
/** Larger originals are not read into memory, as in the browser. */
const READ_MAX_BYTES = 500 * 1024 * 1024;

/**
 * @typedef {{
 *   id: string, filename: string, original_key: string, original_bytes: number,
 *   preview_key: string, thumb_key: string, has_preview: number, print_key: string | null,
 *   watermark_version: string | null, watermark_preview_key: string | null,
 *   watermark_thumb_key: string | null
 * }} PhotoRow
 */

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/**
 * @param {import('@aws-sdk/client-s3').S3Client} client
 * @param {string} Bucket @param {string} Key
 * @returns {Promise<number | null>} its size, or null when it is not there
 */
async function sizeOf(client, Bucket, Key) {
	try {
		return (await client.send(new HeadObjectCommand({ Bucket, Key }))).ContentLength ?? 0;
	} catch (error) {
		// Anything but "not there" (a wrong key, a network fault) must stop the run.
		if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) return null;
		throw error;
	}
}

/** @param {import('sharp').Sharp} image @param {number} edge */
const smaller = (image, edge) =>
	image
		.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
		.jpeg({ quality: QUALITY * 100 })
		.toBuffer();

/**
 * @param {{
 *   databaseUrl: string,
 *   client: import('@aws-sdk/client-s3').S3Client,
 *   bucket: string,
 *   backupBucket?: string,
 *   photographerId?: string,
 *   albumId?: string,
 *   check?: boolean,
 *   restore?: boolean,
 *   log?: (line: string) => void
 * }} options
 */
export async function remakePreviews({
	databaseUrl,
	client,
	bucket,
	backupBucket,
	photographerId,
	albumId,
	check = false,
	restore = false,
	log = () => {}
}) {
	if (restore && !backupBucket) throw new Error('S3_BUCKET_BACKUP is not set');
	const totals = { photos: 0, restored: 0, remade: 0, watermarks: 0, problems: 0 };
	const db = await mysql.createConnection({ uri: databaseUrl, timezone: 'Z' });

	/** @param {string} key @param {Buffer} body */
	const put = (key, body) =>
		client.send(
			new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'image/jpeg' })
		);

	/** @param {string} key @param {string} what */
	async function restoreFile(key, what) {
		const size = backupBucket ? await sizeOf(client, backupBucket, key) : null;
		if (size === null) {
			totals.problems++;
			log(`MISSING  ${what}: not in the backup either`);
			return false;
		}
		if (size > COPY_MAX_BYTES) {
			totals.problems++;
			log(`TOO BIG  ${what}: over 5 GB, copy it back with the AWS CLI`);
			return false;
		}
		if (!restore) {
			totals.problems++;
			log(`MISSING  ${what}: in the backup, use --restore`);
			return false;
		}
		if (!check)
			await client.send(
				new CopyObjectCommand({
					Bucket: bucket,
					Key: key,
					CopySource: `${backupBucket}/${key.split('/').map(encodeURIComponent).join('/')}`
				})
			);
		totals.restored++;
		log(`${check ? 'WOULD RESTORE' : 'RESTORED'}  ${what}`);
		return true;
	}

	/** @param {PhotoRow} p */
	async function one(p) {
		const what = `${p.id} ${p.filename}`;
		let original = await sizeOf(client, bucket, p.original_key);
		if (original === null) {
			if (!(await restoreFile(p.original_key, what))) return;
			original = Number(p.original_bytes);
		}
		if (p.print_key && (await sizeOf(client, bucket, p.print_key)) === null)
			await restoreFile(p.print_key, `${what} (print JPEG)`);
		if (!p.has_preview) return;

		const [preview, thumb] = await Promise.all([
			sizeOf(client, bucket, p.preview_key),
			sizeOf(client, bucket, p.thumb_key)
		]);
		if (preview === null || thumb === null) {
			if (check) {
				totals.remade++;
				log(`WOULD REMAKE  ${what}`);
			} else {
				if (original > READ_MAX_BYTES) {
					totals.problems++;
					log(`CANNOT REMAKE  ${what}: the original is too large to read`);
					return;
				}
				const { Body } = await client.send(
					new GetObjectCommand({ Bucket: bucket, Key: p.original_key })
				);
				const bytes = await /** @type {NonNullable<typeof Body>} */ (Body).transformToByteArray();
				/** @type {Buffer} */ let large;
				/** @type {Buffer} */ let small;
				try {
					large = await smaller(sharp(bytes).autoOrient(), PREVIEW_EDGE);
					small = await smaller(sharp(large), THUMB_EDGE);
				} catch (error) {
					// HEIC and camera raw files: only a browser can read some of these.
					totals.problems++;
					log(`CANNOT REMAKE  ${what}: ${messageOf(error)}`);
					return;
				}
				if (preview === null) await put(p.preview_key, large);
				if (thumb === null) await put(p.thumb_key, small);
				totals.remade++;
				log(`REMADE  ${what}`);
			}
		}

		// The app remakes watermarked copies itself, from the preview, once the version is cleared.
		if (p.watermark_version) {
			const copies = await Promise.all(
				[p.watermark_preview_key, p.watermark_thumb_key].map((key) =>
					key ? sizeOf(client, bucket, key) : Promise.resolve(null)
				)
			);
			if (copies.includes(null)) {
				if (!check)
					await db.execute(
						'UPDATE photo SET watermark_version = NULL WHERE id = ? AND watermark_version = ?',
						[p.id, p.watermark_version]
					);
				totals.watermarks++;
			}
		}
	}

	try {
		let after = '';
		for (;;) {
			const where = ["upload_status = 'ready'", 'id > ?'];
			const params = [after];
			if (photographerId) {
				where.push('photographer_id = ?');
				params.push(photographerId);
			}
			if (albumId) {
				where.push('album_id = ?');
				params.push(albumId);
			}
			const [rows] = await db.execute(
				`SELECT id, filename, original_key, original_bytes, preview_key, thumb_key, has_preview,
					print_key, watermark_version, watermark_preview_key, watermark_thumb_key
				FROM photo WHERE ${where.join(' AND ')} ORDER BY id LIMIT ${PAGE}`,
				params
			);
			const page = /** @type {PhotoRow[]} */ (/** @type {unknown} */ (rows));
			if (!page.length) break;
			for (let i = 0; i < page.length; i += AT_ONCE)
				await Promise.all(page.slice(i, i + AT_ONCE).map(one));
			totals.photos += page.length;
			after = page[page.length - 1].id;
		}
	} finally {
		await db.end();
	}
	return totals;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { values } = parseArgs({
		options: {
			check: { type: 'boolean', default: false },
			restore: { type: 'boolean', default: false },
			photographer: { type: 'string' },
			album: { type: 'string' }
		}
	});
	const { DATABASE_URL, S3_BUCKET_PHOTOS, S3_BUCKET_BACKUP } = process.env;
	if (!DATABASE_URL || !S3_BUCKET_PHOTOS) {
		console.error('DATABASE_URL and S3_BUCKET_PHOTOS must be set');
		process.exit(1);
	}
	const client = storageClient();
	try {
		const t = await remakePreviews({
			databaseUrl: DATABASE_URL,
			client,
			bucket: S3_BUCKET_PHOTOS,
			backupBucket: S3_BUCKET_BACKUP,
			photographerId: values.photographer,
			albumId: values.album,
			check: values.check,
			restore: values.restore,
			log: console.log
		});
		console.log(
			`${values.check ? 'Checked only, nothing changed. ' : ''}${t.photos} files looked at: ` +
				`${t.restored} originals restored, ${t.remade} previews remade, ` +
				`${t.watermarks} watermarked copies queued, ${t.problems} problems.`
		);
		process.exitCode = t.problems ? 1 : 0;
	} catch (error) {
		console.error(messageOf(error));
		process.exitCode = 1;
	} finally {
		client.destroy();
	}
}
