// Gallery email wording (step 14): plain text with placeholders, shared by the server (which
// sends) and the send dialog (which previews). Never HTML (CLAUDE.md rule 5).

export const PLACEHOLDERS = ['album', 'studio', 'date'] as const;
export type WordingValues = Record<(typeof PLACEHOLDERS)[number], string>;

/** Fills {album}, {studio} and {date}. Anything else in braces is left as typed. */
export const fillWording = (text: string, values: WordingValues) =>
	text.replace(/\{(album|studio|date)\}/g, (_, name: keyof WordingValues) => values[name]);

/** Paragraphs split on blank lines; single line breaks kept within a paragraph. */
export const paragraphs = (text: string) =>
	text
		.replace(/\r\n?/g, '\n')
		.split(/\n\s*\n/)
		.map((p) => p.trim())
		.filter(Boolean);

/** "14 June 2026", or empty when the album has no shoot date. */
export const shootDateText = (date: string | null) =>
	date
		? new Intl.DateTimeFormat('en-GB', {
				day: 'numeric',
				month: 'long',
				year: 'numeric',
				timeZone: 'UTC'
			}).format(new Date(`${date}T00:00:00Z`))
		: '';

export type AccessNoteMode = 'share_link' | 'pin' | 'password' | 'invite_emails' | 'invite_link';

/** A line the app adds below the message, so clients know how to get in. */
export function accessNote(mode: AccessNoteMode, studio: string): string | null {
	switch (mode) {
		case 'pin':
			return `You will need the PIN ${studio} gives you to open it.`;
		case 'password':
			return `You will need the password ${studio} gives you to open it.`;
		case 'invite_emails':
			return 'Open the gallery and enter this email address. We will send you a code to sign in.';
		case 'invite_link':
			return 'This link is just for you. Please do not share it.';
		default:
			return null;
	}
}
