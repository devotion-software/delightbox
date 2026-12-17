import { textOn } from '../../design/colour.ts';
import { paragraphs } from '../../email/wording.ts';

// Email templates. Every value is escaped; templates are plain functions, not user HTML
// (CLAUDE.md rule 5). Photographers' own wording is plain text (src/lib/email/wording.ts).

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

/** Confirms deleting an account (step 25). Says plainly what the code does. */
export function deletionCodeEmail(input: {
	appName: string;
	code: string;
	minutes: number;
	businessName: string;
}): RenderedEmail {
	const { appName, code, minutes, businessName } = input;
	const warn = `Entering it deletes the ${appName} account for ${businessName}: every album, photo and gallery, for good.`;
	const ignore =
		'If you did not ask for this, do not enter the code, and sign in to check your account.';
	return {
		subject: `${code} is your code to delete your ${appName} account`,
		html: layout(
			'Your code to delete your account',
			`<p style="margin:0 0 16px">${escapeHtml(warn)} It works for ${minutes} minutes.</p>
<p style="margin:0 0 16px;font-size:32px;font-weight:600;letter-spacing:6px;font-family:ui-monospace,Menlo,monospace">${escapeHtml(code)}</p>
<p style="margin:0;color:#6b6b6b;font-size:14px">${escapeHtml(ignore)}</p>`
		),
		text: `Your code to delete your ${appName} account is ${code}\n\n${warn} It works for ${minutes} minutes.\n\n${ignore}`
	};
}

/** After an account is deleted (step 25), to the address it signed in with. */
export function accountDeletedEmail(input: {
	appName: string;
	businessName: string;
	billedPence: number;
	/** Deleted by Delightbox rather than by the photographer. */
	byAdmin: boolean;
}): RenderedEmail {
	const { appName, businessName, billedPence, byAdmin } = input;
	const lines = [
		byAdmin
			? `${appName} has deleted the account for ${businessName}.`
			: `Your ${appName} account for ${businessName} has been deleted.`,
		'Its albums, photos and galleries have been removed, and its galleries no longer open. Backups that still hold them are deleted within 30 days.',
		billedPence > 0
			? `A final bill of £${(billedPence / 100).toFixed(2)} for storage up to today has been sent. Stripe sends its receipt separately.`
			: 'There is nothing more to pay.'
	];
	return {
		subject: `Your ${appName} account has been deleted`,
		html: layout(
			'Your account has been deleted',
			lines.map((l) => `<p style="margin:0 0 16px">${escapeHtml(l)}</p>`).join('\n')
		),
		text: [...lines, appName].join('\n\n')
	};
}

/** How a studio's emails look (step 14): logo or name at the top, buttons in its colour. */
export type Brand = {
	name: string;
	/** Absolute address of the logo, or null to show the name. */
	logo: { url: string; width: number; height: number } | null;
	colour: string | null;
};

const LOGO_BOX = { width: 200, height: 64 };

function brandHeader(brand: Brand) {
	if (!brand.logo)
		return `<p style="margin:0 0 24px;font-size:12px;font-weight:600;letter-spacing:2px;text-transform:uppercase">${escapeHtml(brand.name)}</p>`;
	const scale = Math.min(1, LOGO_BOX.width / brand.logo.width, LOGO_BOX.height / brand.logo.height);
	const w = Math.round(brand.logo.width * scale);
	const h = Math.round(brand.logo.height * scale);
	return `<p style="margin:0 0 24px"><img src="${escapeHtml(brand.logo.url)}" width="${w}" height="${h}" alt="${escapeHtml(brand.name)}" style="display:block;border:0"></p>`;
}

/** The shared layout with the studio's branding. `bodyHtml` must already be escaped. */
export function brandedLayout(brand: Brand, heading: string, bodyHtml: string): string {
	return `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f3f3f1;font-family:Inter,Arial,sans-serif;color:#161616">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
${brandHeader(brand)}<h1 style="margin:0 0 16px;font-size:22px;font-weight:600">${escapeHtml(heading)}</h1>
${bodyHtml}
</div></body></html>`;
}

/** A button in the brand colour, with whichever text colour reads on it. */
export function brandButton(brand: Brand, href: string, label: string) {
	const bg = brand.colour ?? '#161616';
	return `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 28px;border-radius:999px;background:${bg};color:${textOn(bg)};font-weight:600;text-decoration:none">${escapeHtml(label)}</a></p>`;
}

/** A code for a client invited to a gallery (step 13), in the studio's branding. */
export function clientCodeEmail(input: {
	brand: Brand;
	studio: string;
	album: string;
	code: string;
	minutes: number;
}): RenderedEmail {
	const { brand, studio, album, code, minutes } = input;
	return {
		subject: `${code} is your code for ${album}`,
		html: brandedLayout(
			brand,
			`Your code for ${album}`,
			`<p style="margin:0 0 16px">${escapeHtml(studio)} shared this gallery with you. Enter this code to open it. It works for ${minutes} minutes.</p>
<p style="margin:0 0 16px;font-size:32px;font-weight:600;letter-spacing:6px;font-family:ui-monospace,Menlo,monospace">${escapeHtml(code)}</p>
<p style="margin:0;color:#6b6b6b;font-size:14px">If you did not ask for this, you can ignore this email.</p>`
		),
		text: `Your code for ${album} is ${code}\n\n${studio} shared this gallery with you. The code works for ${minutes} minutes. If you did not ask for this, you can ignore this email.`
	};
}

/** A gallery link sent by a photographer (step 14). */
export function galleryLinkEmail(input: {
	brand: Brand;
	subject: string;
	message: string;
	url: string;
	note: string | null;
}): RenderedEmail {
	const { brand, subject, message, url, note } = input;
	const parts = paragraphs(message);
	const html = brandedLayout(
		brand,
		subject,
		parts
			.map(
				(p) =>
					`<p style="margin:0 0 16px;line-height:1.5">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`
			)
			.join('\n') +
			brandButton(brand, url, 'Open gallery') +
			(note ? `<p style="margin:0 0 16px;line-height:1.5">${escapeHtml(note)}</p>` : '') +
			`<p style="margin:0;color:#6b6b6b;font-size:14px">${escapeHtml(brand.name)} shared this gallery with you. Reply to this email to reach them.</p>`
	);
	const text = [
		...parts,
		`Open gallery: ${url}`,
		...(note ? [note] : []),
		`${brand.name} shared this gallery with you. Reply to this email to reach them.`
	].join('\n\n');
	return { subject, html, text };
}

/**
 * To the photographer, 14 days before an album expires (step 20). Clients are not told
 * (docs/DECISIONS.md).
 */
export function expiryWarningEmail(input: {
	appName: string;
	album: string;
	/** "14 March 2027": the last day it opens. */
	lastDay: string;
	/** "13 April 2027". */
	deletedOn: string;
	url: string;
}): RenderedEmail {
	const { appName, album, lastDay, deletedOn, url } = input;
	const subject = `${album} expires on ${lastDay}`;
	const lines = [
		`Clients can open ${album} until the end of ${lastDay} (UK time). After that its gallery stops opening, and on ${deletedOn} the album and its photos are deleted for good.`,
		'To keep it open, choose a later date or Never on the album page.'
	];
	const html = layout(
		`${album} expires on ${lastDay}`,
		lines.map((l) => `<p style="margin:0 0 16px">${escapeHtml(l)}</p>`).join('\n') +
			`\n<p style="margin:24px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#161616;color:#ffffff;text-decoration:none;font-weight:600">Open the album</a></p>`
	);
	return {
		subject,
		html,
		text: [...lines, `Open the album: ${url}`, `${appName}`].join('\n\n')
	};
}

/**
 * A visitor reported a gallery (step 24): to the platform admins. Says what and where only;
 * the details and the reporter's email stay in the admin area.
 */
export function contentReportEmail(input: {
	appName: string;
	category: string;
	album: string;
	studio: string;
	url: string;
}): RenderedEmail {
	const { appName, category, album, studio, url } = input;
	const subject = `Report: ${category} (${album})`;
	const line = `A visitor reported “${album}” by ${studio}: ${category}.`;
	const html = layout(
		'A gallery was reported',
		`<p style="margin:0 0 16px">${escapeHtml(line)}</p>` +
			`\n<p style="margin:24px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#161616;color:#ffffff;text-decoration:none;font-weight:600">Open the report</a></p>`
	);
	return { subject, html, text: [line, `Open the report: ${url}`, appName].join('\n\n') };
}

const para = (text: string) =>
	`<p style="margin:0 0 16px;line-height:1.5">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;

/**
 * To the buyer, once an order is paid (step 28) or placed to pay later. In the studio's
 * branding; the button opens their private order page.
 */
export function orderEmail(input: {
	brand: Brand;
	number: number;
	album: string;
	total: string;
	itemCount: string;
	url: string;
	/** Null once paid; otherwise how to pay the photographer. */
	instructions: string | null;
	/** Whether the order has downloads (defaults to yes). */
	downloads?: boolean;
	/** Prints (step 33), one line each. */
	prints?: string[];
	/** Where the prints go, as one line. */
	shipTo?: string | null;
}): RenderedEmail {
	const { brand, number, album, total, itemCount, url, instructions } = input;
	const downloads = input.downloads ?? true;
	const prints = input.prints ?? [];
	const paid = instructions === null;
	const subject = paid
		? downloads
			? `Your photos from ${album} are ready`
			: `Your print order #${number} is paid`
		: `Your order #${number}: how to pay`;
	const lines = paid
		? [
				`Thank you. Order #${number} (${itemCount} from ${album}, ${total}) is paid.`,
				...(downloads ? ['Download your full-size photos from your order page.'] : [])
			]
		: [
				`Thank you. Order #${number} (${itemCount} from ${album}) comes to ${total}.`,
				`To pay ${brand.name}:`
			];
	const printLines = prints.length
		? [
				`Your prints:\n${prints.join('\n')}`,
				input.shipTo
					? `${brand.name} will post them to ${input.shipTo}${paid ? '.' : ' once your payment arrives.'}`
					: `${brand.name} will post them to the address you gave.`
			]
		: [];
	const note = [
		...(paid ? [] : [downloads ? 'Your downloads unlock once they mark the order paid.' : '']),
		'Keep this email: the link is private to you.'
	].filter(Boolean);
	const body = [...lines, ...(instructions ? [instructions] : []), ...printLines, ...note];
	// Payment instructions come straight after "To pay …".
	const html = brandedLayout(
		brand,
		paid ? (downloads ? 'Your photos are ready' : 'Your order is paid') : `Order #${number}`,
		body.map(para).join('\n') +
			brandButton(brand, url, 'Open your order') +
			`<p style="margin:0;color:#6b6b6b;font-size:14px">Reply to this email to reach ${escapeHtml(brand.name)}.</p>`
	);
	const text = [
		...body,
		`Open your order: ${url}`,
		`Reply to this email to reach ${brand.name}.`
	].join('\n\n');
	return { subject, html, text };
}

/** To the photographer: a new order (paid online, or placed to pay later). */
export function newOrderEmail(input: {
	appName: string;
	number: number;
	album: string;
	buyer: string;
	total: string;
	itemCount: string;
	paid: boolean;
	url: string;
	/** Prints (step 33), one line each. */
	prints?: string[];
	/** Where to post them, as one line. */
	shipTo?: string | null;
}): RenderedEmail {
	const { appName, number, album, buyer, total, itemCount, paid, url } = input;
	const prints = input.prints ?? [];
	const subject = `New order #${number}: ${total}`;
	const lines = [
		`${buyer} ordered ${itemCount} from ${album}, ${total}.`,
		paid
			? prints.length
				? 'It is paid. Any downloads are unlocked; the prints are yours to post.'
				: 'It is paid: their downloads are unlocked.'
			: 'It is awaiting payment: they have your payment instructions. Mark it paid when the money arrives.',
		...(prints.length
			? [
					`Prints:\n${prints.join('\n')}`,
					input.shipTo
						? `Post to: ${input.shipTo}`
						: 'Their address shows on the order once they have paid.'
				]
			: [])
	];
	const html = layout(
		`New order #${number}`,
		lines.map(para).join('\n') +
			`\n<p style="margin:24px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#161616;color:#ffffff;text-decoration:none;font-weight:600">Open the order</a></p>`
	);
	return { subject, html, text: [...lines, `Open the order: ${url}`, appName].join('\n\n') };
}

/**
 * To the buyer when the photographer changes their order (step 29). Order links are stored
 * hashed, so this cannot repeat it: it points to the email that has it.
 */
export function orderUpdateEmail(input: {
	brand: Brand;
	change: 'paid' | 'cancelled' | 'refunded' | 'started' | 'sent';
	number: number;
	album: string;
	total: string;
	/** Sent prints (step 34): a tracking number or https link, if given. */
	tracking?: string | null;
	/** "16 December 2026": when the order email with the link was sent. */
	placedOn: string;
	/** Whether the order has downloads and prints (step 33); downloads only by default. */
	downloads?: boolean;
	prints?: boolean;
}): RenderedEmail {
	const { brand, change, number, album, total, placedOn } = input;
	const downloads = input.downloads ?? true;
	const prints = input.prints ?? false;
	const subject = {
		paid: downloads
			? `Order #${number} is paid: your photos are ready`
			: `Order #${number} is paid`,
		cancelled: `Order #${number} is cancelled`,
		refunded: `Order #${number} is refunded`,
		started: `Order #${number}: your prints are being prepared`,
		sent: `Order #${number}: your prints are on their way`
	}[change];
	const lines = {
		paid: [
			`${brand.name} has received your payment of ${total} for order #${number} (${album}).`,
			...(downloads ? ['Your full-size photos are ready to download.'] : []),
			...(prints ? [`${brand.name} will post your prints.`] : []),
			`Open your order with the link in our email of ${placedOn}.`
		],
		cancelled: [
			`${brand.name} has cancelled order #${number} (${album}). Nothing was paid, so there is nothing to refund.`
		],
		refunded: [
			`${brand.name} has refunded order #${number} (${album}): ${total}.`,
			downloads
				? 'A card refund usually reaches your account within 5 to 10 working days. The downloads for this order are no longer available.'
				: 'A card refund usually reaches your account within 5 to 10 working days.'
		],
		started: [
			`${brand.name} is preparing the prints for order #${number} (${album}).`,
			`We'll email you again when they are posted. Your order page, from the link in our email of ${placedOn}, shows how it is going.`
		],
		sent: [
			`${brand.name} has posted the prints for order #${number} (${album}).`,
			...(input.tracking ? [`Tracking: ${input.tracking}`] : []),
			`Your order page is at the link in our email of ${placedOn}.`
		]
	}[change];
	const footer = `Reply to this email to reach ${brand.name}.`;
	const html = brandedLayout(
		brand,
		subject,
		lines.map(para).join('\n') +
			`<p style="margin:16px 0 0;color:#6b6b6b;font-size:14px">${escapeHtml(footer)}</p>`
	);
	return { subject, html, text: [...lines, footer].join('\n\n') };
}

/** A new private link to the buyer's order, sent by the photographer (step 29). */
export function orderLinkEmail(input: {
	brand: Brand;
	number: number;
	album: string;
	url: string;
}): RenderedEmail {
	const { brand, number, album, url } = input;
	const subject = `Your link to order #${number}`;
	const lines = [
		`Here is a new link to order #${number} (${album}) from ${brand.name}. Any earlier link no longer works.`,
		'Keep this email: the link is private to you.'
	];
	const html = brandedLayout(
		brand,
		`Order #${number}`,
		lines.map(para).join('\n') + brandButton(brand, url, 'Open your order')
	);
	return { subject, html, text: [...lines, `Open your order: ${url}`].join('\n\n') };
}

/** To the photographer: the bank sent a card refund back, so the order is paid again. */
export function refundFailedEmail(input: {
	appName: string;
	number: number;
	buyer: string;
	url: string;
}): RenderedEmail {
	const { appName, number, buyer, url } = input;
	const subject = `Refund for order #${number} failed`;
	const lines = [
		`The card refund for order #${number} (${buyer}) came back from their bank, so the money is still in your Stripe account.`,
		'The order is marked paid again and their downloads are unlocked. Contact them to return the money another way, or try the refund again from your Stripe Dashboard.'
	];
	const html = layout(
		subject,
		lines.map(para).join('\n') +
			`\n<p style="margin:24px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#161616;color:#ffffff;text-decoration:none;font-weight:600">Open your orders</a></p>`
	);
	return { subject, html, text: [...lines, `Open your orders: ${url}`, appName].join('\n\n') };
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
