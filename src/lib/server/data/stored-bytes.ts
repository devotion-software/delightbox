import { sql } from 'drizzle-orm';
import { photo } from './schema.ts';

/**
 * The bytes a photographer stores for a set of photo rows, for billing and limits: each
 * original, plus its print JPEG if it has one (18 Dec 2026). Every storage sum uses this.
 */
export const storedBytesSum = () =>
	sql<number>`coalesce(sum(${photo.originalBytes} + coalesce(${photo.printBytes}, 0)), 0)`.mapWith(
		Number
	);
