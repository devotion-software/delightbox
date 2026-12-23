import {
	type AnyMySqlColumn,
	bigint,
	boolean,
	date,
	foreignKey,
	index,
	int,
	mediumtext,
	primaryKey,
	mysqlEnum,
	smallint,
	mysqlTable,
	tinyint,
	uniqueIndex,
	varchar,
	char,
	text
} from 'drizzle-orm/mysql-core';
import { z } from 'zod';
import { galleryDesignSchema } from '../../design/schema.ts';
import { METADATA_KINDS } from '../../metadata/kinds.ts';
import { portfolioSettingsSchema } from '../../portfolio/schema.ts';
import { URL_KEY_LENGTH } from '../ids.ts';
import { id, ref, timestamps, utc, validatedJson } from './columns.ts';

// Every table below carries photographer_id. Child tables use composite foreign keys
// (parent id + photographer_id), so the database itself refuses a row that points at
// another photographer's album. The data layer (step 3) is the main guard; this is the
// backstop. See CLAUDE.md rule 1.

const design = validatedJson(galleryDesignSchema);
/** Kinds of metadata (src/lib/metadata/kinds.ts), each once. */
export const metadataKindsSchema = z
	.array(z.enum(METADATA_KINDS))
	.max(METADATA_KINDS.length)
	.refine((kinds) => new Set(kinds).size === kinds.length, 'Each kind once');
const metadataKinds = validatedJson(metadataKindsSchema);
const portfolioSettings = validatedJson(portfolioSettingsSchema);

// --- Sign-in (Better Auth, step 6) --------------------------------------------------------
// Better Auth's own tables, written out here so they follow our conventions (snake_case,
// our IDs, UTC datetime(3)). Property names must match Better Auth's field names; the test
// in auth/schema.db.test.ts checks every field it expects is present.

const email = (name: string) => varchar(name, { length: 254 });

export const user = mysqlTable('user', {
	id: id(),
	name: varchar('name', { length: 200 }).notNull(),
	email: email('email').notNull().unique(),
	emailVerified: boolean('email_verified').notNull().default(false),
	image: varchar('image', { length: 500 }),
	...timestamps
});

export const session = mysqlTable(
	'session',
	{
		id: id(),
		userId: ref('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		token: varchar('token', { length: 255 }).notNull().unique(),
		expiresAt: utc('expires_at').notNull(),
		ipAddress: varchar('ip_address', { length: 64 }),
		userAgent: varchar('user_agent', { length: 500 }),
		...timestamps
	},
	(t) => [index('session_user_idx').on(t.userId)]
);

/** Better Auth requires it; with codes and passkeys only, it stays nearly empty. */
export const account = mysqlTable(
	'account',
	{
		id: id(),
		userId: ref('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		accountId: varchar('account_id', { length: 255 }).notNull(),
		providerId: varchar('provider_id', { length: 64 }).notNull(),
		accessToken: text('access_token'),
		refreshToken: text('refresh_token'),
		idToken: text('id_token'),
		accessTokenExpiresAt: utc('access_token_expires_at'),
		refreshTokenExpiresAt: utc('refresh_token_expires_at'),
		scope: varchar('scope', { length: 500 }),
		password: varchar('password', { length: 255 }), // never set: there are no passwords
		...timestamps
	},
	(t) => [index('account_user_idx').on(t.userId)]
);

/** Short-lived values, such as sign-in codes (stored hashed). */
export const verification = mysqlTable(
	'verification',
	{
		id: id(),
		identifier: varchar('identifier', { length: 320 }).notNull(),
		value: text('value').notNull(),
		expiresAt: utc('expires_at').notNull(),
		...timestamps
	},
	(t) => [index('verification_identifier_idx').on(t.identifier)]
);

export const passkey = mysqlTable(
	'passkey',
	{
		id: id(),
		userId: ref('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 100 }),
		publicKey: text('public_key').notNull(),
		credentialID: varchar('credential_id', { length: 512 }).notNull(),
		counter: bigint('counter', { mode: 'number', unsigned: true }).notNull(),
		deviceType: varchar('device_type', { length: 32 }).notNull(),
		backedUp: boolean('backed_up').notNull(),
		transports: varchar('transports', { length: 255 }),
		aaguid: varchar('aaguid', { length: 64 }),
		createdAt: utc('created_at').$defaultFn(() => new Date())
	},
	(t) => [
		index('passkey_user_idx').on(t.userId),
		index('passkey_credential_idx').on(t.credentialID)
	]
);

/** Sign-up is by invite until billing ships (docs/DECISIONS.md). Codes are stored hashed. */
export const inviteCode = mysqlTable('invite_code', {
	id: id(),
	codeHash: char('code_hash', { length: 64 }).notNull().unique(), // SHA-256, hex
	usesLeft: int('uses_left', { unsigned: true }).notNull(),
	expiresAt: utc('expires_at').notNull(),
	note: varchar('note', { length: 200 }),
	...timestamps
});

/**
 * Someone gave a valid invite code and is waiting for their emailed code. When the user is
 * created the invite use is taken (inviteTakenAt), then the photographer is created and the
 * claim deleted.
 */
export const signupClaim = mysqlTable(
	'signup_claim',
	{
		id: id(),
		email: email('email').notNull().unique(),
		inviteCodeId: ref('invite_code_id')
			.notNull()
			.references(() => inviteCode.id, { onDelete: 'cascade' }),
		businessName: varchar('business_name', { length: 120 }).notNull(),
		expiresAt: utc('expires_at').notNull(),
		inviteTakenAt: utc('invite_taken_at'),
		...timestamps
	},
	(t) => [index('signup_claim_expires_idx').on(t.expiresAt)]
);

// --- Photographer data ----------------------------------------------------------------------

export const photographer = mysqlTable('photographer', {
	id: id(),
	// The sign-in that owns this account. Unique: one photographer per user for now (studio
	// staff logins later would add a separate membership table). Nullable only so the column
	// can be added; sign-up always sets it. A user cannot be deleted while it is set: account
	// deletion goes through the purge (which removes stored files) first.
	userId: ref('user_id')
		.unique()
		.references(() => user.id),
	// Used in gallery addresses: /{slug}/{album}-{key}. Reserved words are blocked in code.
	slug: varchar('slug', { length: 60 }).notNull().unique(),
	businessName: varchar('business_name', { length: 120 }).notNull(),
	brandColour: char('brand_colour', { length: 7 }),
	// Branding (step 14). The logo's key holds a random name that changes with each new logo,
	// so its public address can be cached for good.
	logoKey: varchar('logo_key', { length: 255 }),
	logoWidth: smallint('logo_width', { unsigned: true }),
	logoHeight: smallint('logo_height', { unsigned: true }),
	// The browser-tab icon on their galleries (owner, 18 Dec 2026): a 256px PNG made on the
	// server (icon.ts). Null: the Delightbox icon. Its name changes with each new icon.
	iconKey: varchar('icon_key', { length: 255 }),
	// The photographer's wording for gallery emails; null means the default.
	emailSubject: varchar('email_subject', { length: 200 }),
	emailMessage: text('email_message'),
	// Monthly spending limit in pence (step 23); null means none. New uploads stop once the
	// monthly bill at the new storage level would go over it.
	spendCapPence: int('spend_cap_pence', { unsigned: true }),
	// Suspended by a platform admin (step 24): galleries offline, no new uploads; the
	// photographer can still sign in, see why, pay and download their photos.
	suspendedAt: utc('suspended_at'),
	suspendReason: varchar('suspend_reason', { length: 1000 }),
	// Selling (step 26). Online payment is on by default (spec); turned off, clients see these
	// plain-text instructions and the photographer marks orders paid. Phase 4.
	onlinePayment: boolean('online_payment').notNull().default(true),
	// Selling turned off for the whole account (owner, 18 Dec 2026): no selling, orders or
	// payment screens, and galleries are plain galleries. Paid albums show view-only and print
	// orders are off; each album keeps its settings for when selling is turned back on.
	sellingEnabled: boolean('selling_enabled').notNull().default(true),
	// Public portfolio at /{studio} (owner, 18 Dec 2026). Off: that address is "not found".
	// Null settings: the default portfolio (src/lib/portfolio/schema.ts).
	portfolioEnabled: boolean('portfolio_enabled').notNull().default(false),
	portfolio: portfolioSettings('portfolio'),
	paymentInstructions: varchar('payment_instructions', { length: 2000 }),
	// Prices a new paid album starts with (step 27), in pence. Null: none set.
	defaultPhotoPricePence: int('default_photo_price_pence', { unsigned: true }),
	defaultAlbumPricePence: int('default_album_price_pence', { unsigned: true }),
	// Print price list (step 31): postage per order, in pence; 0 is free.
	postagePence: int('postage_pence', { unsigned: true }).notNull().default(0),
	// The metadata new albums remove at upload (17 Dec 2026). Null: location only.
	metadataRemove: metadataKinds('metadata_remove'),
	...timestamps
});

export const WATERMARK_POSITIONS = [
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
] as const;

/**
 * A photographer's watermark (step 19): their logo or a line of text, drawn onto the copies
 * clients see of a watermarked album. `version` is random and changes with every edit, so
 * copies made with an older version are found and made again.
 */
export const watermark = mysqlTable(
	'watermark',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 60 }).notNull(),
		kind: mysqlEnum('kind', ['text', 'logo']).notNull(),
		text: varchar('text', { length: 60 }),
		// A library font's name, or `upload:{id}` for an uploaded font.
		font: varchar('font', { length: 60 }),
		colour: char('colour', { length: 7 }),
		// The watermark's own copy of the logo, so a new Branding logo changes nothing here.
		logoKey: varchar('logo_key', { length: 255 }),
		position: mysqlEnum('position', WATERMARK_POSITIONS).notNull(),
		// Width as a percentage of the photo's width, and opacity as a percentage.
		size: tinyint('size', { unsigned: true }).notNull(),
		opacity: tinyint('opacity', { unsigned: true }).notNull(),
		version: char('version', { length: 12 }).notNull(),
		...timestamps
	},
	(t) => [
		uniqueIndex('watermark_id_photographer').on(t.id, t.photographerId),
		index('watermark_photographer').on(t.photographerId, t.createdAt)
	]
);

export const album = mysqlTable(
	'album',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		title: varchar('title', { length: 200 }).notNull(),
		slug: varchar('slug', { length: 80 }).notNull(),
		// The unguessable part of the address. Unique across all photographers.
		urlKey: char('url_key', { length: URL_KEY_LENGTH }).notNull().unique(),
		status: mysqlEnum('status', ['draft', 'published']).notNull().default('draft'),
		shootDate: date('shoot_date', { mode: 'string' }),

		// Cover photo must be in this album: checked in the data layer, because a composite
		// key here could not be cleared when the photo is deleted.
		coverPhotoId: ref('cover_photo_id').references((): AnyMySqlColumn => photo.id, {
			onDelete: 'set null'
		}),
		coverFocalX: tinyint('cover_focal_x', { unsigned: true }).notNull().default(50), // %
		coverFocalY: tinyint('cover_focal_y', { unsigned: true }).notNull().default(50), // %
		design: design('design').notNull(),

		// Access (built in step 13). Secrets are hashed; nothing here can be shown again.
		accessMode: mysqlEnum('access_mode', [
			'share_link',
			'pin',
			'password',
			'invite_emails',
			'invite_link'
		])
			.notNull()
			.default('share_link'),
		pinHash: varchar('pin_hash', { length: 255 }),
		passwordHash: varchar('password_hash', { length: 255 }),
		inviteLinkTokenHash: char('invite_link_token_hash', { length: 64 }),
		inviteLinkEnabled: boolean('invite_link_enabled').notNull().default(false),
		// Bumped whenever access changes, which signs out every client session.
		accessVersion: int('access_version', { unsigned: true }).notNull().default(1),

		// Client actions. Saved now; client buttons appear as each feature ships.
		favouritesEnabled: boolean('favourites_enabled').notNull().default(true),
		downloadMode: mysqlEnum('download_mode', ['free', 'paid', 'off']).notNull().default('free'),
		printOrdersEnabled: boolean('print_orders_enabled').notNull().default(false),
		// Paid downloads (step 27), in pence: each photo, and optionally the whole album.
		photoPricePence: int('photo_price_pence', { unsigned: true }),
		albumPricePence: int('album_price_pence', { unsigned: true }),

		// Off by default: location data is stripped in the browser before upload.
		keepLocation: boolean('keep_location').notNull().default(false),
		// The metadata removed from files at upload (17 Dec 2026), copied from the account's
		// default when the album is made. Null (albums from before): location unless
		// keepLocation. Set together with keepLocation, which older releases still read.
		metadataRemove: metadataKinds('metadata_remove'),

		// Clients see copies with this watermark (step 19). Null: no watermark.
		watermarkId: ref('watermark_id'),

		publishedAt: utc('published_at'),
		// The end of the chosen UK day (step 20). The gallery stops opening then, and the album
		// is deleted for good 30 days later. Null: never.
		expiresAt: utc('expires_at'),
		// When the photographer was warned about this expiry; cleared when the date changes.
		expiryWarnedAt: utc('expiry_warned_at'),
		// Taken down by a platform admin (step 24): the gallery does not open and cannot be
		// shared again. The photographer sees the reason and may delete the album.
		takenDownAt: utc('taken_down_at'),
		takedownReason: varchar('takedown_reason', { length: 1000 }),
		// Deleted albums are kept for 30 days so they can be restored.
		deletedAt: utc('deleted_at'),
		// Its place on the photographer's portfolio (owner, 18 Dec 2026), from 0. Null: not
		// listed. Never set for invite-only albums. Unpublished, expired, taken-down and deleted
		// albums keep their place but are not shown.
		portfolioPosition: int('portfolio_position', { unsigned: true }),
		// The downloads an imported album came from (owner, 18 Dec 2026): a short code made in
		// the browser from the zip names, file count and size (src/lib/import/plan.ts), so
		// dropping the same zips again carries on in the same album. Null: not imported.
		importKey: varchar('import_key', { length: 40 }),
		...timestamps
	},
	(t) => [
		uniqueIndex('album_id_photographer').on(t.id, t.photographerId),
		index('album_photographer_created').on(t.photographerId, t.createdAt),
		index('album_import_key').on(t.photographerId, t.importKey),
		// The watermark must be this photographer's. A watermark that albums use cannot be
		// deleted (the data layer refuses first, naming the albums).
		foreignKey({
			name: 'album_watermark_fk',
			columns: [t.watermarkId, t.photographerId],
			foreignColumns: [watermark.id, watermark.photographerId]
		})
	]
);

/**
 * A photographer's album category (owner, 18 Dec 2026), for finding albums on the dashboard. An
 * album can be in several (album_category_link). Seen only by the photographer for now.
 */
export const albumCategory = mysqlTable(
	'album_category',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 60 }).notNull(),
		...timestamps
	},
	(t) => [
		uniqueIndex('album_category_id_photographer').on(t.id, t.photographerId),
		// One "Weddings" per photographer (the collation ignores case).
		uniqueIndex('album_category_name').on(t.photographerId, t.name)
	]
);

/** Which albums are in which categories. Both sides must be the same photographer's. */
export const albumCategoryLink = mysqlTable(
	'album_category_link',
	{
		albumId: ref('album_id').notNull(),
		categoryId: ref('category_id').notNull(),
		photographerId: ref('photographer_id').notNull()
	},
	(t) => [
		primaryKey({ columns: [t.albumId, t.categoryId] }),
		index('album_category_link_category').on(t.categoryId),
		foreignKey({
			name: 'album_category_link_album_fk',
			columns: [t.albumId, t.photographerId],
			foreignColumns: [album.id, album.photographerId]
		}).onDelete('cascade'),
		foreignKey({
			name: 'album_category_link_category_fk',
			columns: [t.categoryId, t.photographerId],
			foreignColumns: [albumCategory.id, albumCategory.photographerId]
		}).onDelete('cascade')
	]
);

export const folder = mysqlTable(
	'folder',
	{
		id: id(),
		photographerId: ref('photographer_id').notNull(),
		albumId: ref('album_id').notNull(),
		name: varchar('name', { length: 120 }).notNull(),
		position: int('position', { unsigned: true }).notNull(),
		...timestamps
	},
	(t) => [
		uniqueIndex('folder_id_album').on(t.id, t.albumId),
		index('folder_album_position').on(t.albumId, t.position),
		foreignKey({
			name: 'folder_album_fk',
			columns: [t.albumId, t.photographerId],
			foreignColumns: [album.id, album.photographerId]
		}).onDelete('cascade')
	]
);

export const photo = mysqlTable(
	'photo',
	{
		id: id(),
		photographerId: ref('photographer_id').notNull(),
		albumId: ref('album_id').notNull(),
		// Optional: photos without a folder show in an untitled section at the top.
		folderId: ref('folder_id'),
		position: int('position', { unsigned: true }).notNull(),
		filename: varchar('filename', { length: 255 }).notNull(),
		// The original's format, read from its bytes when the upload finishes (any file may be
		// uploaded, 17 Dec 2026). application/octet-stream when it is not recognised.
		mimeType: varchar('mime_type', { length: 100 }).notNull(),
		// Whether the browser made a preview and thumbnail. False: a file shown as a tile with
		// its name and type, whose preview and thumbnail keys hold nothing.
		hasPreview: boolean('has_preview').notNull().default(true),
		// The picture's size as shown; 0 for a file without a preview.
		width: int('width', { unsigned: true }).notNull(),
		height: int('height', { unsigned: true }).notNull(),
		// Billing is based on originals (docs/SPEC.md).
		originalBytes: bigint('original_bytes', { mode: 'number', unsigned: true }).notNull(),
		originalKey: varchar('original_key', { length: 255 }).notNull(),
		previewKey: varchar('preview_key', { length: 255 }).notNull(),
		thumbKey: varchar('thumb_key', { length: 255 }).notNull(),
		takenAt: utc('taken_at'),
		// The kinds of metadata removed in the browser before upload (17 Dec 2026). Null: from
		// before, or nothing recorded.
		metadataRemoved: metadataKinds('metadata_removed'),
		// Per-file selling (18 Dec 2026). Download: can be downloaded or bought, as the album's
		// download setting says; off is view only. Printable: offered for prints when the album
		// takes print orders and there is a file to print from (a JPEG original, or a print JPEG).
		downloadable: boolean('downloadable').notNull().default(true),
		printable: boolean('printable').notNull().default(true),
		// A JPEG the photographer uploaded to print from (18 Dec 2026), the same shape as the
		// photo. Never shown or given to clients; counts towards storage with the original.
		printKey: varchar('print_key', { length: 255 }),
		printBytes: bigint('print_bytes', { mode: 'number', unsigned: true }),
		printWidth: int('print_width', { unsigned: true }),
		printHeight: int('print_height', { unsigned: true }),
		printBackedUpAt: utc('print_backed_up_at'),
		uploadStatus: mysqlEnum('upload_status', ['pending', 'ready']).notNull().default('pending'),
		// When the original was copied to the backup bucket (step 8b). Null: not yet.
		backedUpAt: utc('backed_up_at'),
		// The original's CRC-32, for album zips that can resume (step 18). Filled in by a
		// background task after upload. Null: not yet.
		crc32: int('crc32', { unsigned: true }),
		// The watermarked copies clients of a watermarked album see (step 19), and the
		// watermark version that made them. Current when it matches the album's watermark.
		watermarkVersion: char('watermark_version', { length: 12 }),
		watermarkPreviewKey: varchar('watermark_preview_key', { length: 255 }),
		watermarkThumbKey: varchar('watermark_thumb_key', { length: 255 }),
		...timestamps
	},
	(t) => [
		index('photo_album_position').on(t.albumId, t.position),
		index('photo_photographer').on(t.photographerId),
		index('photo_backup_due').on(t.backedUpAt, t.uploadStatus),
		index('photo_checksum_due').on(t.crc32, t.uploadStatus),
		foreignKey({
			name: 'photo_album_fk',
			columns: [t.albumId, t.photographerId],
			foreignColumns: [album.id, album.photographerId]
		}).onDelete('cascade'),
		// A photo's folder must be in the same album. No cascade: a folder holding photos
		// cannot be deleted, and nor can its album, until the photos are moved or deleted.
		// (SET NULL is impossible here: it would also null album_id.) Deletion code removes
		// photos first, which it must do anyway to delete their stored files.
		foreignKey({
			name: 'photo_folder_fk',
			columns: [t.folderId, t.albumId],
			foreignColumns: [folder.id, folder.albumId]
		})
	]
);

export const designPreset = mysqlTable(
	'design_preset',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 80 }).notNull(),
		design: design('design').notNull(),
		...timestamps
	},
	(t) => [index('design_preset_photographer').on(t.photographerId)]
);

// --- Client access (step 13) -----------------------------------------------------------
// Clients have no account. They unlock an album with a PIN, password, emailed code or private
// link and get a session for that album only. Every secret here is hashed (CLAUDE.md rule 4).

/** An address allowed into an "invite only, named emails" album. Stored lower-cased. */
export const albumInvite = mysqlTable(
	'album_invite',
	{
		id: id(),
		photographerId: ref('photographer_id').notNull(),
		albumId: ref('album_id').notNull(),
		email: email('email').notNull(),
		createdAt: utc('created_at')
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => [
		uniqueIndex('album_invite_album_email').on(t.albumId, t.email),
		foreignKey({
			name: 'album_invite_album_fk',
			columns: [t.albumId, t.photographerId],
			foreignColumns: [album.id, album.photographerId]
		}).onDelete('cascade')
	]
);

/**
 * A client's way into one album, for 30 days. The cookie holds a random token; only its
 * SHA-256 is stored. A session counts only while its access_version matches the album's, so
 * changing the album's access signs everyone out. Removing an invited email deletes that
 * person's sessions (cascade).
 */
export const clientSession = mysqlTable(
	'client_session',
	{
		id: id(),
		photographerId: ref('photographer_id').notNull(),
		albumId: ref('album_id').notNull(),
		tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
		accessVersion: int('access_version', { unsigned: true }).notNull(),
		via: mysqlEnum('via', ['pin', 'password', 'email', 'link']).notNull(),
		inviteId: ref('invite_id').references(() => albumInvite.id, { onDelete: 'cascade' }),
		/** The confirmed email, for invited clients (favourites follow it later). */
		email: email('email'),
		expiresAt: utc('expires_at').notNull(),
		createdAt: utc('created_at')
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => [
		index('client_session_expires').on(t.expiresAt),
		foreignKey({
			name: 'client_session_album_fk',
			columns: [t.albumId, t.photographerId],
			foreignColumns: [album.id, album.photographerId]
		}).onDelete('cascade')
	]
);

/** A one-time code emailed to an invited address. One live code per invite. */
export const clientCode = mysqlTable(
	'client_code',
	{
		id: id(),
		inviteId: ref('invite_id')
			.notNull()
			.unique()
			.references(() => albumInvite.id, { onDelete: 'cascade' }),
		codeHash: char('code_hash', { length: 64 }).notNull(),
		attempts: tinyint('attempts', { unsigned: true }).notNull().default(0),
		expiresAt: utc('expires_at').notNull(),
		createdAt: utc('created_at')
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => [index('client_code_expires').on(t.expiresAt)]
);

/**
 * A gallery link emailed to a client (step 14): who, when, and the queued email, whose
 * status is read from the outbox while it is kept (90 days).
 */
export const galleryEmail = mysqlTable(
	'gallery_email',
	{
		id: id(),
		photographerId: ref('photographer_id').notNull(),
		albumId: ref('album_id').notNull(),
		email: email('email').notNull(),
		outboxId: ref('outbox_id'),
		createdAt: utc('created_at')
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => [
		index('gallery_email_album').on(t.albumId, t.createdAt),
		index('gallery_email_photographer').on(t.photographerId, t.createdAt),
		foreignKey({
			name: 'gallery_email_album_fk',
			columns: [t.albumId, t.photographerId],
			foreignColumns: [album.id, album.photographerId]
		}).onDelete('cascade')
	]
);

/**
 * One client's favourites in one album (step 16). An invited client's list follows their
 * confirmed email; anyone else's follows a random token in a cookie for that album (only its
 * SHA-256 is stored). Those clients give a name, so the photographer knows whose list it is.
 */
export const favouriteList = mysqlTable(
	'favourite_list',
	{
		id: id(),
		photographerId: ref('photographer_id').notNull(),
		albumId: ref('album_id').notNull(),
		email: email('email'),
		tokenHash: char('token_hash', { length: 64 }).unique(),
		name: varchar('name', { length: 80 }),
		...timestamps
	},
	(t) => [
		uniqueIndex('favourite_list_id_photographer').on(t.id, t.photographerId),
		uniqueIndex('favourite_list_album_email').on(t.albumId, t.email),
		foreignKey({
			name: 'favourite_list_album_fk',
			columns: [t.albumId, t.photographerId],
			foreignColumns: [album.id, album.photographerId]
		}).onDelete('cascade')
	]
);

/** A photo in a favourites list. Deleting the photo or the list removes it. */
export const favourite = mysqlTable(
	'favourite',
	{
		listId: ref('list_id').notNull(),
		photoId: ref('photo_id')
			.notNull()
			.references(() => photo.id, { onDelete: 'cascade' }),
		photographerId: ref('photographer_id').notNull(),
		createdAt: utc('created_at')
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => [
		primaryKey({ columns: [t.listId, t.photoId] }),
		index('favourite_photo').on(t.photoId),
		foreignKey({
			name: 'favourite_list_fk',
			columns: [t.listId, t.photographerId],
			foreignColumns: [favouriteList.id, favouriteList.photographerId]
		}).onDelete('cascade')
	]
);

/**
 * A photographer's uploaded font (step 15), usable in any of their designs as `upload:{id}`.
 * Served publicly from /brand/, like logos.
 */
export const uploadedFont = mysqlTable(
	'uploaded_font',
	{
		id: id(),
		photographerId: ref('photographer_id').notNull(),
		name: varchar('name', { length: 60 }).notNull(),
		objectKey: varchar('object_key', { length: 120 }).notNull(),
		format: mysqlEnum('format', ['woff2', 'woff', 'ttf', 'otf']).notNull(),
		size: int('size', { unsigned: true }).notNull(),
		createdAt: utc('created_at')
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => [
		index('uploaded_font_photographer').on(t.photographerId, t.createdAt),
		uniqueIndex('uploaded_font_key').on(t.objectKey),
		foreignKey({
			name: 'uploaded_font_photographer_fk',
			columns: [t.photographerId],
			foreignColumns: [photographer.id]
		}).onDelete('cascade')
	]
);

// --- System tables (not owned by a photographer) --------------------------------------

/**
 * Rate-limit counters, one row per key per time window. Shared by every container, so limits
 * hold during a deploy when old and new run together. `key_hash` is SHA-256 of the policy,
 * dimension and value: no emails or IPs are stored.
 */
export const rateLimit = mysqlTable(
	'rate_limit',
	{
		keyHash: char('key_hash', { length: 64 }).notNull(),
		windowStart: bigint('window_start', { mode: 'number', unsigned: true }).notNull(), // epoch ms
		count: int('count', { unsigned: true }).notNull(),
		expiresAt: utc('expires_at').notNull()
	},
	(t) => [
		primaryKey({ name: 'rate_limit_pk', columns: [t.keyHash, t.windowStart] }),
		index('rate_limit_expires').on(t.expiresAt)
	]
);

/**
 * Every email the app sends goes through here (Resend's free tier: 100 a day, 3,000 a month,
 * shared by all email). Sign-in code bodies are wiped once sent or expired (CLAUDE.md rule 4).
 */
export const emailOutbox = mysqlTable(
	'email_outbox',
	{
		id: id(),
		kind: varchar('kind', { length: 40 }).notNull(),
		// 0 = sign-in codes (may use the reserve), 1 = everything else.
		priority: tinyint('priority', { unsigned: true }).notNull(),
		toAddress: varchar('to_address', { length: 320 }).notNull(),
		subject: varchar('subject', { length: 255 }).notNull(),
		html: mediumtext('html'),
		text: mediumtext('text'),
		// Set for emails carrying a secret: body is wiped after sending or at this time.
		wipeAt: utc('wipe_at'),
		status: mysqlEnum('status', ['queued', 'sending', 'sent', 'failed'])
			.notNull()
			.default('queued'),
		attempts: tinyint('attempts', { unsigned: true }).notNull().default(0),
		nextAttemptAt: utc('next_attempt_at').notNull(),
		claimToken: ref('claim_token'),
		lockedUntil: utc('locked_until'),
		providerId: varchar('provider_id', { length: 100 }),
		// Gallery emails (step 14): sent as "{fromName} via Delightbox", replies to the photographer.
		fromName: varchar('from_name', { length: 120 }),
		replyTo: varchar('reply_to', { length: 254 }),
		lastError: varchar('last_error', { length: 500 }),
		// Deleting an account deletes its emails too: they hold client addresses.
		photographerId: ref('photographer_id').references(() => photographer.id, {
			onDelete: 'cascade'
		}),
		sentAt: utc('sent_at'),
		...timestamps
	},
	(t) => [
		index('email_outbox_due').on(t.status, t.priority, t.nextAttemptAt),
		index('email_outbox_sent_at').on(t.sentAt),
		index('email_outbox_claim').on(t.claimToken)
	]
);

/**
 * An upload in progress (step 8). The photo row exists from the start, marked pending, so its
 * position and storage keys are fixed; this row holds what is needed to finish or resume it.
 * Deleted when the upload completes or is cancelled.
 */
export const photoUpload = mysqlTable(
	'photo_upload',
	{
		photoId: ref('photo_id')
			.primaryKey()
			.references(() => photo.id, { onDelete: 'cascade' }),
		photographerId: ref('photographer_id').notNull(),
		// Size and last-modified time of the photographer's file, so dropping the same file
		// again after a reload resumes this upload rather than starting a new one.
		fingerprint: varchar('fingerprint', { length: 100 }).notNull(),
		previewBytes: int('preview_bytes', { unsigned: true }).notNull(),
		thumbBytes: int('thumb_bytes', { unsigned: true }).notNull(),
		// Large originals go up in parts (S3 multipart); null for single-request uploads.
		multipartId: varchar('multipart_id', { length: 255 }),
		partBytes: int('part_bytes', { unsigned: true }),
		createdAt: utc('created_at').notNull()
	},
	(t) => [
		index('photo_upload_photographer').on(t.photographerId, t.createdAt),
		index('photo_upload_created').on(t.createdAt)
	]
);

/**
 * A print JPEG being uploaded (18 Dec 2026). Its bytes count towards storage until it finishes
 * or is cancelled; abandoned after a day, like photo uploads.
 */
export const printUpload = mysqlTable(
	'print_upload',
	{
		photoId: ref('photo_id')
			.primaryKey()
			.references(() => photo.id, { onDelete: 'cascade' }),
		photographerId: ref('photographer_id').notNull(),
		key: varchar('key', { length: 255 }).notNull(),
		bytes: bigint('bytes', { mode: 'number', unsigned: true }).notNull(),
		createdAt: utc('created_at').notNull()
	},
	(t) => [
		index('print_upload_photographer').on(t.photographerId),
		index('print_upload_created').on(t.createdAt)
	]
);

/**
 * Recurring background tasks (step 8b). Every app container checks this table; a task is
 * run by whichever container takes its lock, so two containers never run it at once.
 */
export const scheduledTask = mysqlTable('scheduled_task', {
	name: varchar('name', { length: 60 }).primaryKey(),
	nextRunAt: utc('next_run_at').notNull(),
	lockToken: ref('lock_token'),
	lockedUntil: utc('locked_until'),
	lastStartedAt: utc('last_started_at'),
	lastFinishedAt: utc('last_finished_at'),
	lastResult: varchar('last_result', { length: 255 }),
	lastError: varchar('last_error', { length: 1000 })
});

/**
 * Files to delete from storage (step 8b). Rows are written in the same transaction that
 * removes the database rows, so a storage failure cannot leave files nobody can reach.
 */
export const storageDeletion = mysqlTable(
	'storage_deletion',
	{
		id: id(),
		objectKey: varchar('object_key', { length: 255 }).notNull(),
		// Set for an unfinished multipart upload, which must be cancelled as well.
		multipartId: varchar('multipart_id', { length: 255 }),
		attempts: tinyint('attempts', { unsigned: true }).notNull().default(0),
		nextAttemptAt: utc('next_attempt_at').notNull(),
		claimToken: ref('claim_token'),
		lockedUntil: utc('locked_until'),
		lastError: varchar('last_error', { length: 500 }),
		createdAt: utc('created_at').notNull()
	},
	(t) => [
		index('storage_deletion_due').on(t.nextAttemptAt),
		index('storage_deletion_claim').on(t.claimToken)
	]
);

/**
 * Each photographer's stored original bytes, once a UK day (step 21). A month's bill is the
 * average over its days (src/lib/billing.ts). Days before the account existed have no row and
 * count as zero.
 */
export const usageSnapshot = mysqlTable(
	'usage_snapshot',
	{
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		/** The UK date the sample is for. */
		day: date('day', { mode: 'string' }).notNull(),
		bytes: bigint('bytes', { mode: 'number', unsigned: true }).notNull(),
		takenAt: utc('taken_at').notNull()
	},
	(t) => [primaryKey({ name: 'usage_snapshot_pk', columns: [t.photographerId, t.day] })]
);

/**
 * A photographer's Stripe customer and saved card (step 22). Card details stay with Stripe:
 * only the brand, last four digits and expiry are kept, to show on the Billing page.
 */
export const billingCustomer = mysqlTable('billing_customer', {
	photographerId: ref('photographer_id')
		.primaryKey()
		.references(() => photographer.id, { onDelete: 'cascade' }),
	stripeCustomerId: varchar('stripe_customer_id', { length: 255 }).notNull().unique(),
	paymentMethodId: varchar('payment_method_id', { length: 255 }),
	cardBrand: varchar('card_brand', { length: 30 }),
	cardLast4: char('card_last4', { length: 4 }),
	cardExpMonth: tinyint('card_exp_month', { unsigned: true }),
	cardExpYear: smallint('card_exp_year', { unsigned: true }),
	...timestamps
});

/**
 * One bill per photographer per UK month (step 22). Amounts are pence. A £0 month is kept
 * with status `free` and never sent to Stripe. `pending` rows are waiting to be sent;
 * the other statuses follow the Stripe invoice.
 */
export const invoice = mysqlTable(
	'invoice',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		/** YYYY-MM, UK. */
		month: char('month', { length: 7 }).notNull(),
		averageBytes: bigint('average_bytes', { mode: 'number', unsigned: true }).notNull(),
		amountPence: int('amount_pence', { unsigned: true }).notNull(),
		status: mysqlEnum('status', [
			'free',
			'pending',
			'open',
			'paid',
			'failed',
			'action_required',
			'void',
			'uncollectible'
		]).notNull(),
		/** Charged to the saved card, or emailed with a link to pay (no card on file). */
		collection: mysqlEnum('collection', ['card', 'email']),
		stripeInvoiceId: varchar('stripe_invoice_id', { length: 255 }).unique(),
		number: varchar('number', { length: 60 }),
		hostedUrl: varchar('hosted_url', { length: 1000 }),
		pdfUrl: varchar('pdf_url', { length: 1000 }),
		/** Stripe's time for the last event applied, so an older event cannot undo a newer one. */
		lastEventAt: utc('last_event_at'),
		/** Times the send to Stripe failed; the task stops retrying after a few. */
		sendAttempts: tinyint('send_attempts', { unsigned: true }).notNull().default(0),
		lastError: varchar('last_error', { length: 500 }),
		...timestamps
	},
	(t) => [
		uniqueIndex('invoice_photographer_month').on(t.photographerId, t.month),
		index('invoice_status').on(t.status)
	]
);

/** Stripe webhook events already handled (step 22): each is applied once. */
export const stripeEvent = mysqlTable('stripe_event', {
	id: varchar('id', { length: 255 }).primaryKey(),
	type: varchar('type', { length: 100 }).notNull(),
	receivedAt: utc('received_at').notNull()
});

/**
 * Everything a platform admin does (step 24). IDs are plain columns, not foreign keys, so the
 * record outlives a deleted account or album.
 */
export const adminAction = mysqlTable(
	'admin_action',
	{
		id: id(),
		adminEmail: varchar('admin_email', { length: 320 }).notNull(),
		action: varchar('action', { length: 40 }).notNull(),
		photographerId: char('photographer_id', { length: 25 }),
		albumId: char('album_id', { length: 25 }),
		reportId: char('report_id', { length: 25 }),
		reason: varchar('reason', { length: 1000 }),
		createdAt: utc('created_at').notNull()
	},
	(t) => [index('admin_action_photographer').on(t.photographerId, t.createdAt)]
);

/** A visitor's report of a gallery (step 24). The photographer is never told who sent it. */
export const contentReport = mysqlTable(
	'content_report',
	{
		id: id(),
		albumId: char('album_id', { length: 25 }).notNull(),
		photographerId: char('photographer_id', { length: 25 }).notNull(),
		category: mysqlEnum('category', [
			'illegal',
			'child_safety',
			'copyright',
			'privacy',
			'other'
		]).notNull(),
		details: text('details').notNull(),
		/** For a reply; optional. */
		reporterEmail: varchar('reporter_email', { length: 320 }),
		status: mysqlEnum('status', ['open', 'resolved']).notNull().default('open'),
		resolvedBy: varchar('resolved_by', { length: 320 }),
		resolvedAt: utc('resolved_at'),
		createdAt: utc('created_at').notNull()
	},
	(t) => [index('content_report_status').on(t.status, t.createdAt)]
);

/**
 * Account deletion (step 25): the code emailed to confirm it, stored hashed. One per account;
 * a new request replaces it. 10 minutes, 3 tries.
 */
export const deletionCode = mysqlTable(
	'deletion_code',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.unique()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		codeHash: char('code_hash', { length: 64 }).notNull(),
		attempts: tinyint('attempts', { unsigned: true }).notNull().default(0),
		expiresAt: utc('expires_at').notNull(),
		createdAt: utc('created_at').notNull()
	},
	(t) => [index('deletion_code_expires').on(t.expiresAt)]
);

/**
 * A photographer's API key (owner, 22 Dec 2026), so their own website can list their albums and
 * fetch photos. Read only. Shown once; only its SHA-256 is stored (CLAUDE.md rule 4).
 */
export const apiKey = mysqlTable(
	'api_key',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 60 }).notNull(),
		tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
		/** The key's last four characters, to tell keys apart. */
		lastFour: char('last_four', { length: 4 }).notNull(),
		/** Kept to within a few minutes, so a busy site does not write on every request. */
		lastUsedAt: utc('last_used_at'),
		createdAt: utc('created_at').notNull()
	},
	(t) => [index('api_key_photographer').on(t.photographerId, t.createdAt)]
);

/**
 * The photographer's own Stripe account for selling to clients (step 26): Stripe Accounts v2,
 * full Stripe Dashboard, the photographer pays Stripe's fees and Stripe carries losses. We take
 * no commission. Status is refreshed from Stripe on every account event and on return from
 * Stripe's sign-up pages.
 */
export const sellerAccount = mysqlTable('seller_account', {
	photographerId: ref('photographer_id')
		.primaryKey()
		.references(() => photographer.id, { onDelete: 'cascade' }),
	stripeAccountId: varchar('stripe_account_id', { length: 255 }).notNull().unique(),
	/**
	 * details_needed: Stripe still needs details; pending: Stripe is checking them; active: card
	 * payments work; restricted: Stripe stopped or refused card payments.
	 */
	status: mysqlEnum('status', ['details_needed', 'pending', 'active', 'restricted'])
		.notNull()
		.default('details_needed'),
	/** Stripe wants more details now (or overdue), even while payments work. */
	detailsDue: boolean('details_due').notNull().default(true),
	statusAt: utc('status_at'),
	...timestamps
});

/**
 * The print price list (step 31): one per photographer, used by every album with print orders
 * on. Products (such as "Lustre print") hold sizes; see src/lib/price-list.ts.
 */
export const printProduct = mysqlTable(
	'print_product',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 80 }).notNull(),
		position: int('position', { unsigned: true }).notNull(),
		...timestamps
	},
	(t) => [index('print_product_photographer').on(t.photographerId, t.position)]
);

/**
 * A print size and its price. Measurements are whole tenths of the unit (A4 is 210 × 297 in
 * cm). A size without a price is not on sale. Orders keep their own copy of the label and
 * price, so changing or deleting a size never changes an order.
 */
export const printSize = mysqlTable(
	'print_size',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		productId: ref('product_id')
			.notNull()
			.references(() => printProduct.id, { onDelete: 'cascade' }),
		label: varchar('label', { length: 40 }).notNull().default(''),
		unit: mysqlEnum('unit', ['in', 'cm']).notNull(),
		widthTenths: smallint('width_tenths', { unsigned: true }).notNull(),
		heightTenths: smallint('height_tenths', { unsigned: true }).notNull(),
		pricePence: int('price_pence', { unsigned: true }),
		position: int('position', { unsigned: true }).notNull(),
		...timestamps
	},
	(t) => [
		index('print_size_product').on(t.productId, t.position),
		index('print_size_photographer').on(t.photographerId)
	]
);

/**
 * A client's order (step 28): digital downloads from one album. Clients have no account; the
 * buyer reaches it through a private link whose token is stored hashed (rule 4).
 * checkout: online, waiting on Stripe's payment page (never shown to the photographer; removed
 * if unpaid). awaiting_payment: online payment off, the photographer marks it paid.
 */
export const clientOrder = mysqlTable(
	'client_order',
	{
		id: id(),
		photographerId: ref('photographer_id')
			.notNull()
			.references(() => photographer.id, { onDelete: 'cascade' }),
		/** No foreign key: the order outlives the album as the photographer's record. */
		albumId: ref('album_id').notNull(),
		/** Shown as #1001, counting up per photographer. */
		number: int('number', { unsigned: true }).notNull(),
		tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
		buyerEmail: varchar('buyer_email', { length: 254 }).notNull(),
		buyerName: varchar('buyer_name', { length: 200 }).notNull(),
		albumTitle: varchar('album_title', { length: 200 }).notNull(),
		status: mysqlEnum('status', [
			'checkout',
			'awaiting_payment',
			'paid',
			'in_progress',
			'sent',
			'refunded',
			'cancelled'
		]).notNull(),
		payment: mysqlEnum('payment', ['online', 'offline']).notNull(),
		totalPence: int('total_pence', { unsigned: true }).notNull(),
		stripeAccountId: varchar('stripe_account_id', { length: 255 }),
		stripeSessionId: varchar('stripe_session_id', { length: 255 }).unique(),
		stripePaymentIntentId: varchar('stripe_payment_intent_id', { length: 255 }),
		paidAt: utc('paid_at'),
		/** When the status last changed (step 29). */
		statusChangedAt: utc('status_changed_at'),
		refundedAt: utc('refunded_at'),
		/** Refunded so far; a partial refund made in the Stripe Dashboard leaves the order paid. */
		refundedPence: int('refunded_pence', { unsigned: true }).notNull().default(0),
		stripeRefundId: varchar('stripe_refund_id', { length: 255 }),
		/** When the buyer's email with their link went (once per order; step 30). */
		buyerEmailedAt: utc('buyer_emailed_at'),
		// Prints (step 33). Postage is once per order with prints; the total includes it.
		postagePence: int('postage_pence', { unsigned: true }).notNull().default(0),
		/** Copies of prints ordered: an order with any stops at Paid, for posting. */
		printCopies: int('print_copies', { unsigned: true }).notNull().default(0),
		// Where the prints go: from Stripe's page (online) or the checkout form. UK only.
		shipName: varchar('ship_name', { length: 200 }),
		shipLine1: varchar('ship_line1', { length: 200 }),
		shipLine2: varchar('ship_line2', { length: 200 }),
		shipCity: varchar('ship_city', { length: 100 }),
		shipCounty: varchar('ship_county', { length: 100 }),
		shipPostcode: varchar('ship_postcode', { length: 16 }),
		shipCountry: char('ship_country', { length: 2 }),
		/** A tracking number or https link, given when marked sent (step 34). */
		tracking: varchar('tracking', { length: 200 }),
		...timestamps
	},
	(t) => [
		uniqueIndex('client_order_number').on(t.photographerId, t.number),
		index('client_order_payment_intent').on(t.stripePaymentIntentId),
		index('client_order_album').on(t.albumId, t.status),
		index('client_order_status').on(t.status, t.createdAt)
	]
);

/** What an order bought: one photo, or the whole album (every photo in it, now and later). */
export const clientOrderItem = mysqlTable(
	'client_order_item',
	{
		id: id(),
		orderId: ref('order_id')
			.notNull()
			.references(() => clientOrder.id, { onDelete: 'cascade' }),
		photographerId: ref('photographer_id').notNull(),
		kind: mysqlEnum('kind', ['photo', 'album']).notNull(),
		/** No foreign key: a photo deleted later stays on the order by its filename. */
		photoId: ref('photo_id'),
		filename: varchar('filename', { length: 255 }),
		pricePence: int('price_pence', { unsigned: true }).notNull(),
		/** The item's place in the order: album order at the time of buying. */
		position: int('position', { unsigned: true }).notNull()
	},
	(t) => [index('client_order_item_order').on(t.orderId, t.position)]
);

/**
 * A print in a client's order (step 33): a copy of what was chosen, so later changes to the
 * price list or the album never change it. The crop is in millionths of the photo as shown
 * (turned the right way up): x, y, width and height from 0 to 1,000,000.
 */
export const clientOrderPrint = mysqlTable(
	'client_order_print',
	{
		id: id(),
		orderId: ref('order_id')
			.notNull()
			.references(() => clientOrder.id, { onDelete: 'cascade' }),
		photographerId: ref('photographer_id').notNull(),
		/** No foreign key: a photo deleted later stays on the order by its filename. */
		photoId: ref('photo_id').notNull(),
		filename: varchar('filename', { length: 255 }).notNull(),
		productName: varchar('product_name', { length: 80 }).notNull(),
		sizeLabel: varchar('size_label', { length: 40 }).notNull().default(''),
		unit: mysqlEnum('unit', ['in', 'cm']).notNull(),
		widthTenths: smallint('width_tenths', { unsigned: true }).notNull(),
		heightTenths: smallint('height_tenths', { unsigned: true }).notNull(),
		unitPence: int('unit_pence', { unsigned: true }).notNull(),
		quantity: smallint('quantity', { unsigned: true }).notNull(),
		/** unitPence × quantity. */
		pricePence: int('price_pence', { unsigned: true }).notNull(),
		cropX: int('crop_x', { unsigned: true }).notNull(),
		cropY: int('crop_y', { unsigned: true }).notNull(),
		cropW: int('crop_w', { unsigned: true }).notNull(),
		cropH: int('crop_h', { unsigned: true }).notNull(),
		position: int('position', { unsigned: true }).notNull()
	},
	(t) => [index('client_order_print_order').on(t.orderId, t.position)]
);
