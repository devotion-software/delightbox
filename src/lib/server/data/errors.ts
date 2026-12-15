import type { z } from 'zod';

/**
 * The thing does not exist, or belongs to another photographer. Deliberately the same error
 * for both, so a caller cannot learn that someone else's album exists.
 */
export class NotFoundError extends Error {
	constructor(what: string) {
		super(`${what} not found`);
		this.name = 'NotFoundError';
	}
}

/** The input is well-formed but not allowed (bad value, wrong set of IDs, etc.). */
export class InvalidInputError extends Error {
	constructor(
		message: string,
		readonly issues: { path: PropertyKey[]; message: string }[] = []
	) {
		super(message);
		this.name = 'InvalidInputError';
	}
}

/** Validate input at the edge of the data layer. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
	const result = schema.safeParse(input);
	if (!result.success) {
		throw new InvalidInputError(
			'Invalid input',
			result.error.issues.map((i) => ({ path: i.path, message: i.message }))
		);
	}
	return result.data;
}

/** MariaDB error number from a Drizzle-wrapped error, if any. */
export function dbErrno(error: unknown): number | undefined {
	const cause = (error as { cause?: { errno?: number } } | null)?.cause;
	return cause?.errno;
}

export const ER_DUP_ENTRY = 1062;

/** The request clashes with what is already there (a duplicate photo, too many uploads). */
export class ConflictError extends Error {
	constructor(
		readonly code: string,
		message: string
	) {
		super(message);
		this.name = 'ConflictError';
	}
}
