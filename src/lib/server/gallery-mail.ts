import { z } from 'zod';
import { accessNote, fillWording, shootDateText } from '../email/wording.ts';
import { brandFor, logoView } from './branding.ts';
import { ConflictError, InvalidInputError, type PhotographerData } from './data/index.ts';
import { sendEmail } from './email/index.ts';
import { galleryLinkEmail } from './email/templates.ts';
import { galleryPath, inviteLinkPath } from './gallery-access.ts';
import { normaliseEmail } from './limits.ts';

// Emailing gallery links to clients (step 14). Each recipient gets their own email, from
// "{studio} via Delightbox", replying to the photographer. Queued behind sign-in codes.

/** Gallery emails per photographer in 24 hours: protects the shared email quota. */
export const DAILY_GALLERY_EMAILS = 200;
export const MAX_RECIPIENTS = 50;
const DAY = 24 * 3600_000;

const recipientsSchema = z
	.array(z.string().trim().pipe(z.email('Not an email address')).transform(normaliseEmail))
	.min(1, 'Add at least one email address')
	.max(MAX_RECIPIENTS, `Send to at most ${MAX_RECIPIENTS} people at a time`);

export type SendInput = {
	recipients: string[];
	subject?: string;
	message?: string;
	newInviteLink?: boolean;
};

export async function sendGallery(
	data: PhotographerData,
	albumId: string,
	input: SendInput,
	sender: { origin: string; replyTo: string; now?: Date }
) {
	const parsed = recipientsSchema.safeParse(input.recipients);
	if (!parsed.success)
		throw new InvalidInputError(
			'Invalid input',
			parsed.error.issues.map((i) => ({ path: ['recipients', ...i.path], message: i.message }))
		);
	const recipients = [...new Set(parsed.data)];

	const [album, me, saved] = await Promise.all([
		data.albums.get(albumId),
		data.photographer.get(),
		data.photographer.emailWording()
	]);
	if (album.takenDownAt)
		throw new ConflictError(
			'taken_down',
			'This album was removed by Delightbox, so it cannot be sent.'
		);
	if (me.suspendedAt)
		throw new ConflictError(
			'suspended',
			'Your account is suspended, so your galleries are offline and cannot be sent.'
		);
	if (album.status !== 'published')
		throw new ConflictError('not_published', 'Publish the album before sending it');
	if (album.expiresAt && album.expiresAt <= (sender.now ?? new Date()))
		throw new ConflictError(
			'expired',
			'This album has expired, so its link would not open. Choose a later expiry date first.'
		);
	if (album.accessMode === 'invite_link' && !input.newInviteLink)
		throw new ConflictError(
			'invite_link_needed',
			'The invite link is shown only once. Make a new link to send it.'
		);

	const now = sender.now ?? new Date();
	const sentToday = await data.galleryEmails.countSince(new Date(now.getTime() - DAY));
	if (sentToday + recipients.length > DAILY_GALLERY_EMAILS)
		throw new ConflictError(
			'daily_send_limit',
			`You can send ${DAILY_GALLERY_EMAILS} gallery emails a day. ${Math.max(0, DAILY_GALLERY_EMAILS - sentToday)} left today.`
		);

	const subjectText = (input.subject ?? saved.subject).trim();
	const messageText = (input.message ?? saved.message).trim();
	if (!subjectText || subjectText.length > 200)
		throw new InvalidInputError('Invalid input', [
			{ path: ['subject'], message: 'Write a subject of up to 200 characters' }
		]);
	if (!messageText)
		throw new InvalidInputError('Invalid input', [
			{ path: ['message'], message: 'Write a message' }
		]);

	let url = sender.origin + galleryPath(me.slug, album.slug, album.urlKey);
	if (album.accessMode === 'invite_link')
		url = sender.origin + inviteLinkPath(await data.access.newInviteLink(albumId));
	if (album.accessMode === 'invite_emails') await data.access.addInvites(albumId, recipients);

	const values = {
		album: album.title,
		studio: me.businessName,
		date: shootDateText(album.shootDate)
	};
	const email = galleryLinkEmail({
		brand: brandFor(me, sender.origin),
		subject: fillWording(subjectText, values).slice(0, 200),
		message: fillWording(messageText, values),
		url,
		note: accessNote(album.accessMode, me.businessName)
	});
	const sends: { email: string; outboxId: string }[] = [];
	for (const to of recipients) {
		const outboxId = await sendEmail({
			kind: 'gallery_link',
			priority: 1,
			to,
			...email,
			photographerId: me.id,
			fromName: me.businessName,
			replyTo: sender.replyTo,
			// An invite link is a secret: its email body is wiped once sent.
			...(album.accessMode === 'invite_link' ? { wipeAt: new Date(now.getTime() + 7 * DAY) } : {})
		});
		sends.push({ email: to, outboxId });
	}
	await data.galleryEmails.record(albumId, sends);
	return { sent: recipients.length };
}

/** What the send dialog needs: branding, saved wording and the album's details. */
export async function sendDialogData(data: PhotographerData, albumId: string) {
	const [album, me, wording, sent] = await Promise.all([
		data.albums.get(albumId),
		data.photographer.get(),
		data.photographer.emailWording(),
		data.galleryEmails.list(albumId)
	]);
	return {
		brand: { name: me.businessName, logo: logoView(me), colour: me.brandColour },
		wording: { subject: wording.subject, message: wording.message },
		values: { album: album.title, studio: me.businessName, date: shootDateText(album.shootDate) },
		accessMode: album.accessMode,
		note: accessNote(album.accessMode, me.businessName),
		sent: sent.map((s) => ({
			id: s.id,
			email: s.email,
			status: s.status,
			createdAt: s.createdAt.toISOString()
		}))
	};
}

export type SendDialogData = Awaited<ReturnType<typeof sendDialogData>>;
