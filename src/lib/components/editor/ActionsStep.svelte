<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { request } from '#lib/editor/request.ts';
	import type { SendDialogData } from '#lib/server/gallery-mail.ts';
	import Button from '../admin/Button.svelte';
	import ExpiryPicker from '../admin/ExpiryPicker.svelte';
	import SendDialog from '../admin/SendDialog.svelte';
	import Choice from './Choice.svelte';

	// Step 8: what clients can do. Saved now; each appears for clients as its feature ships.
	// Then publishing, which the editor's footer button does.

	type Settings = {
		favouritesEnabled: boolean;
		downloadMode: 'free' | 'paid' | 'off';
		printOrdersEnabled: boolean;
		watermarkId: string | null;
		expiresOn: string | null;
		expiresAt: string | Date | null;
		deletesAt: string | Date | null;
	};
	type Props = {
		albumId: string;
		settings: Settings;
		publishedPath: string | null;
		sending: SendDialogData;
		/** The photographer's watermarks (made on the Branding page). */
		watermarks: { id: string; name: string }[];
		/** After a save, so the preview shows the change (hearts on or off). */
		onsaved?: () => void;
	};
	let {
		albumId,
		settings,
		publishedPath,
		sending,
		watermarks,
		onsaved = () => {}
	}: Props = $props();
	let sendOpen = $state(false);
	let sentNotice = $state('');

	// svelte-ignore state_referenced_locally
	let favourites = $state<'on' | 'off'>(settings.favouritesEnabled ? 'on' : 'off');
	// svelte-ignore state_referenced_locally
	let downloads = $state(settings.downloadMode);
	// svelte-ignore state_referenced_locally
	let prints = $state<'on' | 'off'>(settings.printOrdersEnabled ? 'on' : 'off');
	// svelte-ignore state_referenced_locally
	let watermark = $state(settings.watermarkId ?? '');
	let status = $state('');

	let first = true;
	$effect(() => {
		const body = {
			favouritesEnabled: favourites === 'on',
			printOrdersEnabled: prints === 'on',
			watermarkId: watermark || null,
			...(downloads === 'paid' ? {} : { downloadMode: downloads })
		};
		if (first) {
			first = false;
			return;
		}
		status = 'Saving…';
		request('PATCH', `/albums/${albumId}`, body).then(
			() => {
				status = 'Saved';
				onsaved();
			},
			(e: unknown) => (status = e instanceof Error ? e.message : 'Not saved.')
		);
	});

	const address = $derived(publishedPath ? `${page.url.origin}${publishedPath}` : null);
	let copied = $state(false);
	async function copy() {
		if (!address) return;
		await navigator.clipboard.writeText(address);
		copied = true;
	}
</script>

<Choice
	legend="Favourites"
	options={[
		{ value: 'on', label: 'On' },
		{ value: 'off', label: 'Off' }
	]}
	bind:value={favourites}
/>
<Choice
	legend="Downloads"
	options={[
		{ value: 'free', label: 'Free' },
		{ value: 'paid', label: 'Paid', disabled: true },
		{ value: 'off', label: 'Off' }
	]}
	bind:value={downloads}
	hint="Paid downloads arrive with online sales."
/>
<Choice
	legend="Print orders"
	options={[
		{ value: 'on', label: 'On' },
		{ value: 'off', label: 'Off' }
	]}
	bind:value={prints}
/>
<div class="field">
	<label for="watermark">Watermark</label>
	<select id="watermark" bind:value={watermark} aria-describedby="watermark-hint">
		<option value="">None</option>
		{#each watermarks as w (w.id)}<option value={w.id}>{w.name}</option>{/each}
	</select>
	<p class="muted" id="watermark-hint">
		{#if watermark && downloads === 'free'}
			Downloads are free, so clients can still download the clean originals.
		{:else if watermark}
			Clients see only watermarked photos. New copies take a few minutes to make.
		{:else}
			Make watermarks on the <a href={resolve('/(app)/account/branding')}>Branding</a> page.
		{/if}
	</p>
</div>
<ExpiryPicker
	{albumId}
	expiresOn={settings.expiresOn}
	expiresAt={settings.expiresAt}
	deletesAt={settings.deletesAt}
	onsaved={() => onsaved()}
/>
<p class="muted">Clients will see print orders when that feature arrives.</p>
<p class="status" role="status">{status}</p>

{#if address}
	<div class="published" role="status">
		<strong>Your gallery is published</strong>
		<p class="address">{address}</p>
		<div class="row">
			<Button variant="primary" onclick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the full public address -->
			<a class="open" href={address} target="_blank" rel="noopener">Open gallery</a>
			<Button onclick={() => (sendOpen = true)}>Send by email</Button>
		</div>
		{#if sentNotice}<p class="address">{sentNotice}</p>{/if}
	</div>
	<SendDialog
		{albumId}
		bind:open={sendOpen}
		info={sending}
		onsent={(n) => (sentNotice = `Sending to ${n} ${n === 1 ? 'person' : 'people'}.`)}
	/>
{/if}

<style>
	.field {
		display: grid;
		gap: 6px;
	}
	.field label {
		font-weight: 600;
	}
	select {
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.muted a {
		color: var(--fg);
	}
	.muted {
		margin: 0;
		color: var(--muted);
	}
	.status {
		min-height: 1.5em;
		margin: 0;
		color: var(--muted);
	}
	.published {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 16px;
		border-radius: 12px;
		background: var(--ok-soft);
	}
	.address {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 16px;
	}
	.open {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--fg);
	}
</style>
