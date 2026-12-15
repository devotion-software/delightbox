import { eq, type Column } from 'drizzle-orm';
import type { Db } from './db.ts';

/** A database handle or an open transaction: both run the same queries. */
export type Executor = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

export type Context = {
	db: Db;
	/** Injected so tests can move time (30-day restore window, etc.). */
	now: () => Date;
};

/**
 * The tenancy filter. Every query on a photographer-owned table goes through this, so the
 * photographer_id condition is written once, not remembered in each query.
 */
export const owned = (table: { photographerId: Column }, photographerId: string) =>
	eq(table.photographerId, photographerId);

export const RESTORE_WINDOW_DAYS = 30;
export const restoreCutoff = (now: Date) =>
	new Date(now.getTime() - RESTORE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
