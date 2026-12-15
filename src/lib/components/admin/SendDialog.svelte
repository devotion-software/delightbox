<script lang="ts">
	import type { SendDialogData } from '#lib/server/gallery-mail.ts';
	import { ApiError, request } from '#lib/editor/request.ts';
	import Button from './Button.svelte';
	import Dialog from './Dialog.svelte';
	import EmailPreview from './EmailPreview.svelte';
	import Notice from './Notice.svelte';

	// Email a published gallery's link (step 14). One email per person, from "{studio} via
	// Delightbox"; replies go to the photographer.

	type Props = {
		albumId: string;
		open: boolean;
		info: SendDialogData;
		onsent?: (count: number) => void;
	};
	let { albumId, open = $bindable(false), info, onsent = () => {} }: Props = $props();

	let recipients = $state('');
	// svelte-ignore state_referenced_locally
	let subject = $state(info.wording.subject);
	// svelte-ignore state_referenced_locally
	let message = $state(info.wording.message);
	let newLink = $state(false);
	let errors = $state<Record<string, string>>({});
	let busy = $state(false);

	const list = $derived(recipients.split(/[\s,;]+/).filter(Boolean));
	const linkMode = $derived(info.accessMode === 'invite_link');

	async function send(event: SubmitEvent) {
		event.preventDefault();
		errors = {};
		if (!list.length) {
			errors = { recipients: 'Add at least one email address.' };
			return;
		}
		busy = true;
		try {
			const res = await request<{ sent: number }>('POST', `/albums/${albumId}/send`, {
				recipients: list,
				subject,
				message,
				...(linkMode ? { newInviteLink: newLink } : {})
			});
			recipients = '';
			open = false;
			onsent(res.sent);
		} catch (e) {
			if (e instanceof ApiError && e.issues.length)
				errors = Object.fromEntries(
					e.issues.map((i) => [
						i.path[0] === 'recipients' ? 'recipients' : (i.path[0] ?? 'form'),
						i.path[0] === 'recipients' && typeof i.path[1] !== 'undefined'
							? `${list[Number(i.path[1])] ?? 'An address'}: ${i.message}`
							: i.message
					])
				);
			else errors = { form: e instanceof Error ? e.message : 'Not sent.' };
		} finally {
			busy = false;
		}
	}
</script>

<Dialog bind:open title="Send by email" wide>
	{#snippet children(close: () => void)}
		<form class="send" onsubmit={send} novalidate>
			<div class="fields">
				{#if errors.form}<Notice kind="error"><p>{errors.form}</p></Notice>{/if}
				<div class="field">
					<label for="send-to">To</label>
					<p class="hint" id="send-to-hint">
						Up to 50 email addresses, separated by commas or new lines.
					</p>
					<textarea
						id="send-to"
						bind:value={recipients}
						rows="3"
						autocomplete="off"
						spellcheck="false"
						aria-describedby="send-to-hint{errors.recipients ? ' send-to-error' : ''}"
						aria-invalid={errors.recipients ? true : undefined}></textarea>
					{#if errors.recipients}
						<p class="error" id="send-to-error">{errors.recipients}</p>
					{/if}
				</div>
				<div class="field">
					<label for="send-subject">Subject</label>
					<input
						id="send-subject"
						bind:value={subject}
						maxlength="200"
						aria-invalid={errors.subject ? true : undefined}
					/>
					{#if errors.subject}<p class="error">{errors.subject}</p>{/if}
				</div>
				<div class="field">
					<label for="send-message">Message</label>
					<textarea id="send-message" bind:value={message} rows="6" maxlength="5000"></textarea>
					{#if errors.message}<p class="error">{errors.message}</p>{/if}
				</div>
				{#if info.accessMode === 'invite_emails'}
					<p class="hint">Everyone you send this to is added to the album's guest list.</p>
				{:else if info.accessMode === 'pin' || info.accessMode === 'password'}
					<p class="hint">
						The {info.accessMode === 'pin' ? 'PIN' : 'password'} is not in the email: it is stored hashed.
						Send it to your clients another way.
					</p>
				{:else if linkMode}
					<label class="check">
						<input type="checkbox" bind:checked={newLink} />
						<span>
							Make a new invite link for this email. The old link stops working and anyone using it
							must be sent the new one.
						</span>
					</label>
				{/if}
				<div class="actions">
					<Button onclick={close}>Cancel</Button>
					<Button type="submit" variant="primary" {busy} disabled={linkMode && !newLink}>
						Send to {list.length || ''}
						{list.length === 1 ? 'person' : 'people'}
					</Button>
				</div>
			</div>
			<EmailPreview brand={info.brand} {subject} {message} values={info.values} note={info.note} />
		</form>
	{/snippet}
</Dialog>

<style>
	.send {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 24px;
		align-items: start;
	}
	@media (max-width: 760px) {
		.send {
			grid-template-columns: 1fr;
		}
	}
	.fields {
		display: grid;
		gap: 16px;
	}
	.field {
		display: grid;
		gap: 6px;
	}
	label {
		font-weight: 600;
	}
	.hint,
	.error {
		margin: 0;
		font-size: 14px;
	}
	.hint {
		color: var(--muted);
	}
	.error {
		color: var(--danger, #b3261e);
	}
	input,
	textarea {
		box-sizing: border-box;
		width: 100%;
		padding: 12px 14px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.check {
		display: flex;
		gap: 10px;
		font-weight: 400;
	}
	.check input {
		width: 24px;
		height: 24px;
		flex: none;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
