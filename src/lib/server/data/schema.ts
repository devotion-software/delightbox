import {
	type AnyMySqlColumn,
	bigint,
	boolean,
	date,
	foreignKey,
	index,
	int,
	mysqlEnum,
	mysqlTable,
	tinyint,
	uniqueIndex,
	varchar,
	char
} from 'drizzle-orm/mysql-core';
import { galleryDesignSchema } from '../../design/schema.ts';
import { URL_KEY_LENGTH } from '../ids.ts';
import { id, ref, timestamps, utc, validatedJson } from './columns.ts';

// Every table below carries photographer_id. Child tables use composite foreign keys
// (parent id + photographer_id), so the database itself refuses a row that points at
// another photographer's album. The data layer (step 3) is the main guard; this is the
// backstop. See CLAUDE.md rule 1.

const design = validatedJson(galleryDesignSchema);

export const photographer = mysqlTable('photographer', {
	id: id(),
	// Used in gallery addresses: /{slug}/{album}-{key}. Reserved words are blocked in code.
	slug: varchar('slug', { length: 60 }).notNull().unique(),
	businessName: varchar('business_name', { length: 120 }).notNull(),
	brandColour: char('brand_colour', { length: 7 }),
	logoKey: varchar('logo_key', { length: 255 }),
	...timestamps
});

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

		// Off by default: location data is stripped in the browser before upload.
		keepLocation: boolean('keep_location').notNull().default(false),

		publishedAt: utc('published_at'),
		expiresAt: utc('expires_at'),
		// Deleted albums are kept for 30 days so they can be restored.
		deletedAt: utc('deleted_at'),
		...timestamps
	},
	(t) => [
		uniqueIndex('album_id_photographer').on(t.id, t.photographerId),
		index('album_photographer_created').on(t.photographerId, t.createdAt)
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
		mimeType: varchar('mime_type', { length: 100 }).notNull(),
		width: int('width', { unsigned: true }).notNull(),
		height: int('height', { unsigned: true }).notNull(),
		// Billing is based on originals (docs/SPEC.md).
		originalBytes: bigint('original_bytes', { mode: 'number', unsigned: true }).notNull(),
		originalKey: varchar('original_key', { length: 255 }).notNull(),
		previewKey: varchar('preview_key', { length: 255 }).notNull(),
		thumbKey: varchar('thumb_key', { length: 255 }).notNull(),
		takenAt: utc('taken_at'),
		uploadStatus: mysqlEnum('upload_status', ['pending', 'ready']).notNull().default('pending'),
		...timestamps
	},
	(t) => [
		index('photo_album_position').on(t.albumId, t.position),
		index('photo_photographer').on(t.photographerId),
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
