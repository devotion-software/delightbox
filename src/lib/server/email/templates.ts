// Email templates. Every value is escaped; templates are plain functions, not user HTML
// (CLAUDE.md rule 5). Photographers' editable wording arrives in step 14.

const ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);

export type RenderedEmail = { subject: string; html: string; text: string };

/** Minimal shared layout. `bodyHtml` must already be escaped. */
export function layout(heading: string, bodyHtml: string): string {
	return `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f3f3f1;font-family:Inter,Arial,sans-serif;color:#161616">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
<h1 style="margin:0 0 16px;font-size:22px;font-weight:600">${escapeHtml(heading)}</h1>
${bodyHtml}
</div></body></html>`;
}

/** Sign-in and sign-up both use this: a code is a code. */
export function signinCodeEmail(input: { appName: string; code: string; minutes: number }) {
	const { appName, code, minutes } = input;
	return {
		subject: `${code} is your ${appName} sign-in code`,
		html: layout(
			`Your ${appName} sign-in code`,
			`<p style="margin:0 0 16px">Enter this code to sign in. It works for ${minutes} minutes.</p>
<p style="margin:0 0 16px;font-size:32px;font-weight:600;letter-spacing:6px;font-family:ui-monospace,Menlo,monospace">${escapeHtml(code)}</p>
<p style="margin:0;color:#6b6b6b;font-size:14px">If you did not ask for this, you can ignore this email.</p>`
		),
		text: `Your ${appName} sign-in code is ${code}\n\nIt works for ${minutes} minutes. If you did not ask for this, you can ignore this email.`
	};
}

/** A code for a client invited to a gallery (step 13). No account: the code is the way in. */
export function clientCodeEmail(input: {
	studio: string;
	album: string;
	code: string;
	minutes: number;
}): RenderedEmail {
	const { studio, album, code, minutes } = input;
	return {
		subject: `${code} is your code for ${album}`,
		html: layout(
			`Your code for ${album}`,
			`<p style="margin:0 0 16px">${escapeHtml(studio)} shared this gallery with you. Enter this code to open it. It works for ${minutes} minutes.</p>
<p style="margin:0 0 16px;font-size:32px;font-weight:600;letter-spacing:6px;font-family:ui-monospace,Menlo,monospace">${escapeHtml(code)}</p>
<p style="margin:0;color:#6b6b6b;font-size:14px">If you did not ask for this, you can ignore this email.</p>`
		),
		text: `Your code for ${album} is ${code}\n\n${studio} shared this gallery with you. The code works for ${minutes} minutes. If you did not ask for this, you can ignore this email.`
	};
}

/** Used by the email tests. */
export function testEmail(name: string): RenderedEmail {
	return {
		subject: 'Test email',
		html: layout(
			'Test email',
			`<p style="margin:0">Hello ${escapeHtml(name)}, email is working.</p>`
		),
		text: `Hello ${name}, email is working.`
	};
}
