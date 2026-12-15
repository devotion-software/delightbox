/** A short, human name for a browser, e.g. "Safari on iPhone". Used for passkeys and devices. */
export function deviceName(userAgent: string | null | undefined): string {
	const ua = userAgent ?? '';
	const os = /iPhone/.test(ua)
		? 'iPhone'
		: /iPad/.test(ua)
			? 'iPad'
			: /Android/.test(ua)
				? 'Android'
				: /Mac OS X|Macintosh/.test(ua)
					? 'Mac'
					: /Windows/.test(ua)
						? 'Windows'
						: /CrOS/.test(ua)
							? 'Chromebook'
							: /Linux/.test(ua)
								? 'Linux'
								: null;
	const browser = /Edg\//.test(ua)
		? 'Edge'
		: /Firefox\/|FxiOS/.test(ua)
			? 'Firefox'
			: /OPR\//.test(ua)
				? 'Opera'
				: /Chrome\/|CriOS/.test(ua)
					? 'Chrome'
					: /Safari\//.test(ua)
						? 'Safari'
						: null;
	if (browser && os) return `${browser} on ${os}`;
	return browser ?? os ?? 'Unknown device';
}
