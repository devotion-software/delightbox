// Display formats for the admin screens. Sizes use decimal units (1 GB = 1,000,000,000
// bytes), the same as billing (docs/SPEC.md).

export function formatBytes(bytes: number): string {
	if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1).replace(/\.0$/, '')} GB`;
	if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
	if (bytes > 0) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
	return '0 GB';
}

export const plural = (n: number, one: string, many = `${one}s`) =>
	`${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** "15 Dec 2026". Dates are shown in UK style (home market, docs/SPEC.md). */
export const formatDate = (value: Date | string) =>
	new Date(value).toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC'
	});

export const statusLabel = (status: 'draft' | 'published') =>
	status === 'published' ? 'Shared' : 'Draft';

/**
 * "612 photos · 14.2 GB · Shared", as on the dashboard mockup, then the expiry (step 20):
 * "Expires 14 Mar 2027", or "Expired" once its last day has passed.
 */
export function albumMeta(
	a: {
		photoCount: number;
		totalBytes: number;
		status: 'draft' | 'published';
		expiresOn?: string | null;
		expiresAt?: Date | string | null;
		takenDown?: object | null;
	},
	now: Date = new Date()
) {
	const parts =
		a.photoCount === 0
			? ['No photos yet']
			: [plural(a.photoCount, 'photo'), formatBytes(a.totalBytes)];
	const expiry =
		!a.expiresOn || !a.expiresAt
			? []
			: isExpired(a.expiresAt, now)
				? ['Expired']
				: [`Expires ${formatDate(a.expiresOn)}`];
	if (a.takenDown) return [...parts, 'Removed by Delightbox'].join(' · ');
	return [...parts, statusLabel(a.status), ...expiry].join(' · ');
}

export function daysLeft(until: Date | string, now = new Date()) {
	return Math.max(0, Math.ceil((new Date(until).getTime() - now.getTime()) / 86_400_000));
}

/** Whether an album with this expiry has stopped opening (step 20). */
export const isExpired = (expiresAt: Date | string | null | undefined, now = new Date()) =>
	!!expiresAt && new Date(expiresAt).getTime() <= now.getTime();
