import type { AuthFailure } from './auth-client.ts';

// Plain-English messages for sign-in failures. Shared by the sign-in and sign-up pages.

export function waitText(seconds: number) {
	if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
	const minutes = Math.ceil(seconds / 60);
	return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export function authErrorMessage(f: AuthFailure | null): string {
	if (!f) return 'Something went wrong. Please try again.';
	if (f.status === 429) {
		return f.retryAfter
			? `Too many tries. Try again in ${waitText(f.retryAfter)}.`
			: 'Too many tries. Try again later.';
	}
	switch (f.code) {
		case 'INVALID_OTP':
			return "That code isn't right. Check the email and try again.";
		case 'OTP_EXPIRED':
			return 'That code has expired. Ask for a new one.';
		case 'TOO_MANY_ATTEMPTS':
			return 'Too many wrong tries for this code. Ask for a new one.';
		case 'INVITE_REQUIRED':
			return 'Your sign-up took too long or the invite has been used. Please start again.';
		case 'INVALID_EMAIL':
			return 'Enter a valid email address.';
	}
	if (f.status === 0 || f.status >= 500) return 'We could not reach the server. Please try again.';
	return 'Something went wrong. Please try again.';
}
