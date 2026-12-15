<script lang="ts">
	import { page } from '$app/state';
	import { request } from '#lib/editor/request.ts';
	import type { SendDialogData } from '#lib/server/gallery-mail.ts';
	import Button from '../admin/Button.svelte';
	import SendDialog from '../admin/SendDialog.svelte';
	import Choice from './Choice.svelte';

	// Step 8: what clients can do. Saved now; each appears for clients as its feature ships.
	// Then publishing, which the editor's footer button does.

	type Settings = {
		favouritesEnabled: boolean;
		downloadMode: 'free' | 'paid' | 'off';
		printOrdersEnabled: boolean;
	};
	type Props = {
		albumId: string;
		settings: Settings;
		publishedPath: string | null;
		sending: SendDialogData;
		/** After a save, so the preview shows the change (hearts on or off). */
		onsaved?: () => void;
	};
	let { albumId, settings, publishedPath, sending, onsaved = () => {} }: Props = $props();
	let sendOpen = $state(false);
	let sentNotice = $state('');

	// svelte-ignore state_referenced_locally
	let favourites = $state<'on' | 'off'>(settings.favouritesEnabled ? 'on' : 'off');
	// svelte-ignore state_referenced_locally
	let downloads = $state(settings.downloadMode);
	// svelte-ignore state_referenced_locally
	let prints = $state<'on' | 'off'>(settings.printOrdersEnabled ? 'on' : 'off');
	let status = $state('');

	let first = true;
	$effect(() => {
		const body = {
			favouritesEnabled: favourites === 'on',
			printOrdersEnabled: prints === 'on',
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
<p class="muted">Clients will see these as each feature arrives.</p>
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
		color: var(--fg);
	}
</style>
