// Album expiry dates (step 20). A photographer picks a day; the album expires at the end of
// that day, UK time. Shared by the server and the browser, so both show the same day.

const ZONE = 'Europe/London';
const DAY = 24 * 3600_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days before expiry that the photographer is warned. */
export const EXPIRY_WARNING_DAYS = 14;
/** Days after expiry that an album is deleted for good. */
export const EXPIRY_GRACE_DAYS = 30;

const parts = new Intl.DateTimeFormat('en-GB', {
	timeZone: ZONE,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});

/** The UK date and time of an instant, as numbers. */
function london(at: Date) {
	const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
	return {
		y: Number(p.year),
		m: Number(p.month),
		d: Number(p.day),
		h: Number(p.hour),
		min: Number(p.minute)
	};
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Today's date in the UK, as YYYY-MM-DD. */
export function ukToday(now: Date = new Date()) {
	const { y, m, d } = london(now);
	return iso(y, m, d);
}

/** Midnight at the start of a UK date, as an instant. Midnight is never in a clock change. */
function ukMidnight(date: string) {
	const match = DATE.exec(date);
	if (!match) throw new Error(`Not a date: ${date}`);
	const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
	const { h, min } = london(new Date(guess));
	// The UK is UTC or UTC+1, so at UTC midnight the UK clock reads 00:00 or 01:00.
	return new Date(guess - (h * 60 + min) * 60_000);
}

/** The instant an album chosen to expire on `date` stops opening: the end of that UK day. */
export function expiresAtFor(date: string) {
	const match = DATE.exec(date)!;
	const next = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1));
	return ukMidnight(next.toISOString().slice(0, 10));
}

/** The UK day an album expires on (the last day it opens). */
export function expiryDay(expiresAt: Date) {
	return ukToday(new Date(expiresAt.getTime() - 1));
}

/** A UK date some months on, kept within the month (31 January + 1 month = 28 or 29 February). */
export function addMonths(date: string, months: number) {
	const [y, m, d] = date.split('-').map(Number);
	const target = new Date(Date.UTC(y, m - 1 + months, 1));
	const lastDay = new Date(
		Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
	).getUTCDate();
	return iso(target.getUTCFullYear(), target.getUTCMonth() + 1, Math.min(d, lastDay));
}

/** When an album that expired at `expiresAt` is deleted for good. */
export const deletedForGoodAt = (expiresAt: Date) =>
	new Date(expiresAt.getTime() + EXPIRY_GRACE_DAYS * DAY);

/** "14 March 2027", for a UK date. */
export function longDate(date: string) {
	const [y, m, d] = date.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});
}
