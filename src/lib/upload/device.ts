// Which device the uploader runs on, for advice only (never for security).

/**
 * Whether this is an iPhone or iPad. iPads say they are Macs (`MacIntel`), so a "Mac" with a
 * touch screen counts too.
 */
export function isAppleTouchDevice(
	nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>
) {
	if (/\b(iPhone|iPad|iPod)\b/.test(nav.userAgent)) return true;
	return nav.platform === 'MacIntel' && nav.maxTouchPoints > 1;
}
