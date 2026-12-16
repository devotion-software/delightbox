// Platform billing arithmetic (step 21, docs/SPEC.md "Platform billing"). Pure functions,
// shared by the server and the browser so the cost preview matches the bill. Money is integer
// pence (CLAUDE.md rule 7); byte sums use BigInt so no step loses precision.

/** 1 GB = 1,000,000,000 bytes (docs/SPEC.md). */
export const GB = 1_000_000_000;
export const FREE_BYTES = GB;
export const PENCE_PER_GB = 5;
/** Anyone whose average is over 1 GB pays at least this. */
export const MINIMUM_PENCE = 100;

/**
 * The bill for a month, from the sum of its daily stored bytes and its number of days: the
 * average above 1 GB at 5p a GB, fractions included, rounded to the nearest penny (halves up),
 * at least £1 once the average is over 1 GB.
 */
export function billPence(byteDays: bigint, days: number): number {
	if (days <= 0) return 0;
	const d = BigInt(days);
	const free = BigInt(FREE_BYTES) * d;
	if (byteDays <= free) return 0;
	// pence = (average - 1 GB) × 5 / 1 GB = (byteDays - free) × 5 / (days × 1 GB)
	const numerator = (byteDays - free) * BigInt(PENCE_PER_GB) * 2n;
	const denominator = d * BigInt(GB) * 2n;
	const pence = Number((numerator + denominator / 2n) / denominator);
	return Math.max(MINIMUM_PENCE, pence);
}

/** The bill for a month at a steady average. */
export const billForAverage = (averageBytes: number) => billPence(BigInt(averageBytes), 1);

/**
 * The month so far: daily stored bytes for the days that have passed (today included), with
 * the month's length. Days before the account existed count as zero (owner, Phase 3).
 */
export type MonthSoFar = {
	days: number;
	/** One value per day so far. */
	daily: number[];
	/** Stored now. */
	storedBytes: number;
};

const sum = (values: number[]) => values.reduce((t, v) => t + BigInt(v), 0n);

/** The month's bill if storage stays as it is now for the rest of the month. */
export function estimatePence(m: MonthSoFar) {
	const rest = Math.max(0, m.days - m.daily.length);
	return billPence(sum(m.daily) + BigInt(m.storedBytes) * BigInt(rest), m.days);
}

/** The average stored over the days so far. */
export function averageSoFar(m: MonthSoFar) {
	if (m.daily.length === 0) return m.storedBytes;
	return Number(sum(m.daily) / BigInt(m.daily.length));
}

/**
 * What adding `bytes` now does to this month's estimate, and to a full month's bill at the
 * new level. Shown before an upload.
 */
export function costOfAdding(m: MonthSoFar, bytes: number) {
	const now = estimatePence(m);
	const after = estimatePence({ ...m, storedBytes: m.storedBytes + bytes });
	return {
		thisMonthPence: after - now,
		monthlyPence: billForAverage(m.storedBytes + bytes) - billForAverage(m.storedBytes)
	};
}

/** "£1.85", "34p", "£0.00". */
export function formatPence(pence: number) {
	if (pence > 0 && pence < 100) return `${pence}p`;
	return `£${(pence / 100).toFixed(2)}`;
}
