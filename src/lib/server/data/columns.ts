import { char, customType, datetime } from 'drizzle-orm/mysql-core';
import type { z } from 'zod';
import { ID_LENGTH, newId } from '../ids.ts';

/** Primary key: random 25-character lowercase ID, made by the app. */
export const id = () =>
	char('id', { length: ID_LENGTH })
		.primaryKey()
		.$defaultFn(() => newId());

/** A reference to another table's ID. */
export const ref = (name: string) => char(name, { length: ID_LENGTH });

/** UTC, millisecond precision. The pool is set to UTC in db.ts. */
export const utc = (name: string) => datetime(name, { mode: 'date', fsp: 3 });

export const timestamps = {
	createdAt: utc('created_at')
		.notNull()
		.$defaultFn(() => new Date()),
	updatedAt: utc('updated_at')
		.notNull()
		.$defaultFn(() => new Date())
		.$onUpdateFn(() => new Date())
};

/**
 * JSON stored as text and validated both ways. MariaDB's JSON type is an alias for LONGTEXT,
 * so the driver returns a string, and Drizzle's own `json()` column does not parse it back.
 * Validating on read too means a bad row fails loudly instead of reaching a page.
 */
export const validatedJson = <S extends z.ZodType>(schema: S) =>
	customType<{ data: z.output<S>; driverData: string }>({
		dataType: () => 'json',
		toDriver: (value) => JSON.stringify(schema.parse(value)),
		fromDriver: (value) => schema.parse(typeof value === 'string' ? JSON.parse(value) : value)
	});
