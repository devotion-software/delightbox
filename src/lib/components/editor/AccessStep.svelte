<script lang="ts">
	import { page } from '$app/state';
	import type { AccessView } from '#lib/server/access-view.ts';
	import { ApiError, request } from '#lib/editor/request.ts';
	import Button from '../admin/Button.svelte';
	import Choice from './Choice.svelte';

	// Step 7: who can open the gallery (docs/SPEC.md, album access). Choosing a chip shows what
	// that mode needs; nothing changes for clients until the photographer confirms it. PINs,
	// passwords and invite links are shown once, when made, and never again.

	type Access = AccessView['access'];
	type Mode = Access['mode'];
	type Kind = 'share_link' | 'pin' | 'password' | 'invite';
	type Props = { albumId: string; path: string; published: boolean; access: Access };
	let { albumId, path, published, access: initial }: Props = $props();

	// svelte-ignore state_referenced_locally
	let access = $state(initial);
	const kindOf = (m: Mode): Kind => (m === 'invite_emails' || m === 'invite_link' ? 'invite' : m);
	// svelte-ignore state_referenced_locally
	let kind = $state<Kind>(kindOf(initial.mode));
	// svelte-ignore state_referenced_locally
	let inviteBy = $state<'invite_emails' | 'invite_link'>(
		initial.mode === 'invite_link' ? 'invite_link' : 'invite_emails'
	);
	const chosen = $derived<Mode>(kind === 'invite' ? inviteBy : kind);
	const current = $derived(chosen === access.mode);

	let pin = $state('');
	let password = $state('');
	let emails = $state('');
	let shownPin = $state<string | null>(null);
	let shownLink = $state<string | null>(null);
	let status = $state('');
	let problem = $state('');
	let busy = $state(false);

	const address = $derived(`${page.url.origin}${path}`);
	const signsOut = 'Anyone who already opened the gallery will need to unlock it again.';

	async function run(action: () => Promise<void>, done: string) {
		busy = true;
		problem = '';
		status = 'Saving…';
		try {
			await action();
			status = done;
		} catch (e) {
			status = '';
			problem =
				e instanceof ApiError && e.issues.length ? e.issues[0].message : (e as Error).message;
		} finally {
			busy = false;
		}
	}

	type Saved = { access: Access; pin?: string; inviteLink?: string };
	const save = (body: object, done: string) =>
		run(async () => {
			const res = await request<Saved>('PUT', `/albums/${albumId}/access`, body);
			access = res.access;
			shownPin = res.pin ?? null;
			if (res.inviteLink) shownLink = res.inviteLink;
			pin = '';
			password = '';
		}, done);

	const usePin = () =>
		save(
			pin.trim() ? { mode: 'pin', pin } : { mode: 'pin', newPin: true },
			current ? 'New PIN saved.' : 'The gallery now asks for a PIN.'
		);
	const usePassword = () =>
		save(
			{ mode: 'password', password },
			current ? 'New password saved.' : 'The gallery now asks for a password.'
		);

	const addInvites = () =>
		run(async () => {
			const list = emails.split(/[\s,;]+/).filter(Boolean);
			if (!list.length) throw new Error('Type an email address to invite.');
			const res = await request<{ invites: Access['invites'] }>(
				'POST',
				`/albums/${albumId}/invites`,
				{ emails: list }
			);
			access.invites = res.invites;
			emails = '';
		}, 'Invited.');

	const removeInvite = (invite: Access['invites'][number]) =>
		run(async () => {
			await request('DELETE', `/albums/${albumId}/invites/${invite.id}`);
			access.invites = access.invites.filter((i) => i.id !== invite.id);
		}, `Removed ${invite.email}.`);

	const replaceLink = () =>
		run(async () => {
			const res = await request<{ inviteLink: string }>('POST', `/albums/${albumId}/invite-link`);
			shownLink = res.inviteLink;
			access.inviteLinkEnabled = true;
		}, 'New link made. The old one no longer works.');

	const switchOffLink = () =>
		run(async () => {
			await request('DELETE', `/albums/${albumId}/invite-link`);
			shownLink = null;
			access.inviteLinkEnabled = false;
		}, 'The link is switched off.');

	let copied = $state('');
	async function copy(text: string) {
		await navigator.clipboard.writeText(text);
		copied = text;
	}

	const MODE_NAMES: Record<Mode, string> = {
		share_link: 'Anyone with the link',
		pin: 'Link and PIN',
		password: 'Link and password',
		invite_emails: 'Invited email addresses',
		invite_link: 'Private invite link'
	};
</script>

<p class="now">Now: <strong>{MODE_NAMES[access.mode]}</strong></p>

<Choice
	legend="Who can open the gallery"
	options={[
		{ value: 'share_link', label: 'Share link' },
		{ value: 'pin', label: 'PIN' },
		{ value: 'password', label: 'Password' },
		{ value: 'invite', label: 'Invite only' }
	]}
	bind:value={kind}
/>

{#if kind === 'invite'}
	<Choice
		legend="Invite by"
		options={[
			{ value: 'invite_emails', label: 'Named emails' },
			{ value: 'invite_link', label: 'Invite link' }
		]}
		bind:value={inviteBy}
	/>
{/if}

{#if chosen === 'share_link'}
	<p class="muted">
		The address cannot be guessed, so only people you send it to can open the gallery.
	</p>
	<p class="box">{address}</p>
	{#if !current}
		<Button
			variant="primary"
			{busy}
			onclick={() => save({ mode: 'share_link' }, 'Anyone with the link can now open the gallery.')}
		>
			Use share link
		</Button>
	{/if}
{:else if chosen === 'pin'}
	<p class="muted">Clients open the link, then type a 6-digit PIN.</p>
	{#if shownPin}
		<div class="secret" role="group" aria-label="The PIN">
			<p>PIN <strong class="code">{shownPin}</strong></p>
			<p class="muted">Copy it now: it is shown only once.</p>
			<Button onclick={() => copy(shownPin!)}>{copied === shownPin ? 'Copied' : 'Copy PIN'}</Button>
		</div>
	{:else if current && access.pinSet}
		<p class="muted">A PIN is set. It was shown when it was made and cannot be shown again.</p>
	{/if}
	<label class="field">
		<span>
			{current ? 'New PIN' : 'PIN'} <span class="muted">(optional: leave blank to make one)</span>
		</span>
		<input bind:value={pin} inputmode="numeric" maxlength="9" autocomplete="off" />
	</label>
	<Button variant="primary" {busy} onclick={usePin}>{current ? 'Change PIN' : 'Use a PIN'}</Button>
{:else if chosen === 'password'}
	<p class="muted">Clients open the link, then type a password you choose.</p>
	{#if current && access.passwordSet}
		<p class="muted">A password is set. It cannot be shown again; type a new one to change it.</p>
	{/if}
	<label class="field">
		<span>
			{current ? 'New password' : 'Password'} <span class="muted">(8 to 100 characters)</span>
		</span>
		<input bind:value={password} maxlength="100" autocomplete="off" spellcheck="false" />
	</label>
	<Button variant="primary" {busy} disabled={password.length < 8} onclick={usePassword}>
		{current ? 'Change password' : 'Use a password'}
	</Button>
{:else if chosen === 'invite_emails'}
	<p class="muted">
		Only these addresses can open the gallery. Each person types their email on the gallery and gets
		a code. No account needed.
	</p>
	<div class="add">
		<label class="field grow">
			<span>Emails to invite</span>
			<input
				bind:value={emails}
				type="text"
				inputmode="email"
				autocomplete="off"
				placeholder="name@example.com"
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						void addInvites();
					}
				}}
			/>
		</label>
		<Button {busy} onclick={addInvites}>Invite</Button>
	</div>
	<p class="hint">Separate several addresses with commas or spaces.</p>
	{#if access.invites.length}
		<ul class="invites" aria-label="Invited">
			{#each access.invites as invite (invite.id)}
				<li>
					<span>{invite.email}</span>
					<Button
						variant="quiet"
						aria-label="Remove {invite.email}"
						onclick={() => removeInvite(invite)}
					>
						Remove
					</Button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">No one is invited yet.</p>
	{/if}
	{#if !current}
		<Button
			variant="primary"
			{busy}
			disabled={!access.invites.length}
			onclick={() =>
				save({ mode: 'invite_emails' }, 'Only invited addresses can now open the gallery.')}
		>
			Use named emails
		</Button>
	{/if}
{:else if chosen === 'invite_link'}
	<p class="muted">
		Anyone holding this private link can open the gallery. Its normal address does not open it.
	</p>
	{#if shownLink && access.inviteLinkEnabled}
		<div class="secret" role="group" aria-label="The invite link">
			<p class="box">{shownLink}</p>
			<p class="muted">Copy it now: it is shown only once.</p>
			<Button onclick={() => copy(shownLink!)}>
				{copied === shownLink ? 'Copied' : 'Copy link'}
			</Button>
		</div>
	{:else if current && access.inviteLinkEnabled}
		<p class="muted">The link was shown when it was made. Replace it to get a new one.</p>
	{:else if current}
		<p class="warning">The link is switched off, so no client can open the gallery.</p>
	{/if}
	{#if current}
		<div class="row">
			<Button {busy} onclick={replaceLink}>
				{access.inviteLinkEnabled ? 'Replace link' : 'Make a new link'}
			</Button>
			{#if access.inviteLinkEnabled}
				<Button variant="quiet" {busy} onclick={switchOffLink}>Switch off</Button>
			{/if}
		</div>
	{:else}
		<Button
			variant="primary"
			{busy}
			onclick={() =>
				save({ mode: 'invite_link' }, 'The gallery now opens only from its private link.')}
		>
			Use an invite link
		</Button>
	{/if}
{/if}

{#if !current || chosen === 'pin' || chosen === 'password' || chosen === 'invite_link'}
	<p class="hint">{signsOut}</p>
{/if}
{#if !published}<p class="hint">The gallery opens once you publish it.</p>{/if}
{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
<p class="status" role="status">{status}</p>

<style>
	.now {
		margin: 0;
	}
	.muted,
	.hint {
		margin: 0;
		color: var(--muted);
	}
	.hint {
		font-size: 14px;
	}
	.box {
		margin: 0;
		padding: 14px 16px;
		border-radius: 12px;
		background: var(--soft);
		overflow-wrap: anywhere;
	}
	.secret {
		display: grid;
		gap: 8px;
		justify-items: start;
		padding: 16px;
		border: 1px solid var(--fg);
		border-radius: 12px;
	}
	.secret p {
		margin: 0;
	}
	.code {
		margin-left: 8px;
		font-family: ui-monospace, Menlo, monospace;
		font-size: 24px;
		letter-spacing: 0.15em;
	}
	.field {
		display: grid;
		gap: 6px;
	}
	.field > span {
		font-weight: 600;
	}
	.field .muted {
		font-weight: 400;
	}
	input {
		box-sizing: border-box;
		width: 100%;
		min-height: 48px;
		padding: 0 14px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.add {
		display: flex;
		align-items: flex-end;
		gap: 8px;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.invites {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.invites li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 48px;
		border-bottom: 1px solid var(--line);
		overflow-wrap: anywhere;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.warning {
		margin: 0;
		padding: 12px 16px;
		border-radius: 12px;
		background: #fdf0d5;
		color: #5c3d00;
	}
	.problem {
		margin: 0;
		color: var(--danger, #b3261e);
	}
	.status {
		min-height: 1.5em;
		margin: 0;
		color: var(--muted);
	}
</style>
