import { stripeBilling } from './stripe.ts';
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { METADATA_KINDS } from '../metadata/kinds.ts';
import { ConflictError, InvalidInputError, NotFoundError, forPhotographer } from './data/index.ts';
import { deleteSoon } from './jobs/index.ts';
import { storage } from './storage/index.ts';
import { IncompleteUploadError, RejectedFileError, uploadService } from './uploads.ts';
import { apiError } from './auth/access.ts';

// Shared plumbing for /api/v1 endpoints. hooks.server.ts has already refused anyone signed out.

/** The signed-in photographer's data. The ID comes from the session, never the request. */
export const dataFor = (event: Pick<RequestEvent, 'locals'>) =>
	forPhotographer(event.locals.photographerId!);

/** Uploads and photo deletion for the signed-in photographer. */
export const uploadsFor = (event: Pick<RequestEvent, 'locals'>) =>
	uploadService(dataFor(event), storage, deleteSoon, stripeBilling.enabled);

class UnsupportedMediaType extends Error {}

/**
 * The request body as JSON. Requiring the JSON content type means a browser on another site
 * cannot send it without a CORS preflight, which we never grant.
 */
export async function jsonBody<S extends z.ZodType>(request: Request, schema: S) {
	const type = request.headers.get('content-type') ?? '';
	if (!/^application\/json\b/i.test(type)) throw new UnsupportedMediaType();
	const raw: unknown = await request.json().catch(() => {
		throw new InvalidInputError('Body is not valid JSON');
	});
	const result = schema.safeParse(raw);
	if (!result.success) {
		throw new InvalidInputError(
			'Invalid input',
			result.error.issues.map((i) => ({ path: i.path, message: i.message }))
		);
	}
	return result.data;
}

/** Turns data-layer errors into JSON responses. Another photographer's ID is a plain 404. */
export function api<E extends RequestEvent>(handler: (event: E) => Promise<Response>) {
	return async (event: E) => {
		try {
			return await handler(event);
		} catch (error) {
			if (error instanceof NotFoundError) return apiError(404, 'not_found');
			if (error instanceof InvalidInputError) {
				return apiError(400, 'invalid_input', {
					issues: error.issues.map((i) => ({ path: i.path.map(String), message: i.message }))
				});
			}
			if (error instanceof ConflictError) {
				return apiError(409, error.code, { message: error.message });
			}
			if (error instanceof IncompleteUploadError) {
				return apiError(409, 'incomplete_upload', { missing: error.missing });
			}
			if (error instanceof RejectedFileError) {
				return apiError(422, 'rejected_file', { reason: error.reason, message: error.message });
			}
			if (error instanceof UnsupportedMediaType) {
				return apiError(415, 'unsupported_media_type', { expected: 'application/json' });
			}
			throw error;
		}
	};
}

export const ok = (body: unknown, status = 200) =>
	Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export const noContent = () => new Response(null, { status: 204 });

/** Inputs the API accepts. Strict: unknown fields are an error, not silently ignored. */
export const inputs = {
	createAlbum: z.strictObject({
		title: z.string(),
		shootDate: z.string().nullable().optional(),
		startingPoint: z.enum(['editorial', 'studio', 'cinematic']).optional(),
		presetId: z.string().optional()
	}),
	updateAlbum: z.strictObject({
		title: z.string().optional(),
		shootDate: z.string().nullable().optional(),
		keepLocation: z.boolean().optional(),
		/** The kinds of metadata removed from files at upload (17 Dec 2026). */
		metadataRemove: z.array(z.enum(METADATA_KINDS)).optional(),
		favouritesEnabled: z.boolean().optional(),
		/** Paid needs a price per photo and nothing stopping the photographer selling (step 27). */
		downloadMode: z.enum(['free', 'paid', 'off']).optional(),
		photoPricePence: z.number().nullable().optional(),
		albumPricePence: z.number().nullable().optional(),
		printOrdersEnabled: z.boolean().optional(),
		/** One of the photographer's watermarks, or null for none (step 19). */
		watermarkId: z.string().nullable().optional(),
		/** The last day (UK) the gallery opens, YYYY-MM-DD, or null for never (step 20). */
		expiresOn: z.string().nullable().optional()
	}),
	/** Checked in full by the data layer (the design schema). */
	design: z.record(z.string(), z.unknown()),
	preset: z.strictObject({ name: z.string(), design: z.record(z.string(), z.unknown()) }),
	presetName: z.strictObject({ name: z.string() }),
	fontName: z.strictObject({ name: z.string() }),
	/** Checked in full by the data layer (photographer.ts). */
	branding: z.strictObject({
		businessName: z.string().optional(),
		slug: z.string().optional(),
		brandColour: z.string().nullable().optional()
	}),
	emailWording: z.strictObject({ subject: z.string(), message: z.string() }),
	/** Per-file selling (18 Dec 2026). */
	photoSelling: z.strictObject({
		photoIds: z.array(z.string()).min(1).max(10_000),
		downloadable: z.boolean().optional(),
		printable: z.boolean().optional()
	}),
	startPrintJpeg: z.strictObject({ bytes: z.number() }),
	/** The metadata new albums remove at upload (17 Dec 2026). */
	uploadSettings: z.strictObject({ metadataRemove: z.array(z.enum(METADATA_KINDS)) }),
	sendGallery: z.strictObject({
		recipients: z.array(z.string().max(254)).min(1).max(50),
		subject: z.string().max(200).optional(),
		message: z.string().max(5000).optional(),
		/** Invite-link albums: make a new link to put in the email (the old one stops working). */
		newInviteLink: z.boolean().optional()
	}),
	/** Checked in full by the data layer (access.ts). */
	access: z.strictObject({
		mode: z.string(),
		pin: z.string().optional(),
		newPin: z.boolean().optional(),
		password: z.string().optional()
	}),
	invites: z.strictObject({ emails: z.array(z.string()).min(1).max(500) }),
	unlock: z.union([
		z.strictObject({ pin: z.string().max(20) }),
		z.strictObject({ password: z.string().max(200) })
	]),
	codeRequest: z.strictObject({ email: z.string().max(254) }),
	codeVerify: z.strictObject({ email: z.string().max(254), code: z.string().max(20) }),
	folderName: z.strictObject({ name: z.string() }),
	/** Checked in full by the data layer (imports.ts). */
	prepareImport: z.record(z.string(), z.unknown()),
	apiKeyName: z.strictObject({ name: z.string() }),
	categoryName: z.strictObject({ name: z.string() }),
	portfolio: z.strictObject({
		enabled: z.boolean().optional(),
		settings: z.record(z.string(), z.unknown()).optional(),
		startFrom: z.record(z.string(), z.unknown()).optional()
	}),
	portfolioAlbums: z.strictObject({ albumIds: z.array(z.string()).max(500) }),
	portfolioListed: z.strictObject({ listed: z.boolean() }),
	albumCategories: z.strictObject({ categoryIds: z.array(z.string()).max(50) }),
	/** Checked in full by the data layer (uploads.ts); any object gets that far. */
	startUpload: z.record(z.string(), z.unknown()),
	partNumbers: z.strictObject({
		partNumbers: z.array(z.number().int().min(1).max(10_000)).min(1).max(100)
	}),
	photoIds: z.strictObject({ photoIds: z.array(z.string()).min(1).max(1000) }),
	cover: z.strictObject({
		photoId: z.string().optional(),
		focalX: z.number().int().min(0).max(100).optional(),
		focalY: z.number().int().min(0).max(100).optional()
	}),
	/** Checked in full by the data layer (photos.place). */
	placePhotos: z.strictObject({
		photoIds: z.array(z.string()).min(1).max(2000),
		folderId: z.string().nullable(),
		beforePhotoId: z.string().nullable()
	}),
	folderOrder: z.strictObject({ folderIds: z.array(z.string()).max(500) }),
	/**
	 * A watermark (step 19). Checked in full by the data layer. A logo watermark copies the
	 * Branding logo when made, and again only when `newLogo` is sent.
	 */
	createWatermark: z.discriminatedUnion('kind', [
		z.strictObject({
			kind: z.literal('text'),
			name: z.string(),
			text: z.string(),
			font: z.string(),
			colour: z.string(),
			position: z.string(),
			size: z.number(),
			opacity: z.number()
		}),
		z.strictObject({
			kind: z.literal('logo'),
			name: z.string(),
			position: z.string(),
			size: z.number(),
			opacity: z.number()
		})
	]),
	updateWatermark: z.strictObject({
		name: z.string().optional(),
		text: z.string().optional(),
		font: z.string().optional(),
		colour: z.string().optional(),
		position: z.string().optional(),
		size: z.number().optional(),
		opacity: z.number().optional(),
		newLogo: z.literal(true).optional()
	}),
	/** Unsaved settings to draw on the sample photo; `watermarkId` for its own logo copy. */
	watermarkSample: z.strictObject({
		kind: z.enum(['text', 'logo']),
		text: z.string().max(60).optional(),
		font: z.string().max(60).optional(),
		colour: z
			.string()
			.regex(/^#[0-9a-f]{6}$/i)
			.optional(),
		position: z.enum([
			'top-left',
			'top',
			'top-right',
			'left',
			'centre',
			'right',
			'bottom-left',
			'bottom',
			'bottom-right',
			'tiled'
		]),
		size: z.number().int().min(5).max(50),
		opacity: z.number().int().min(10).max(100),
		watermarkId: z.string().optional()
	})
};
