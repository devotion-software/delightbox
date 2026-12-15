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

/** Used by the dev check below; real templates (sign-in codes) arrive in step 6. */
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
