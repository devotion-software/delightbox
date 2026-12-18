<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ApiError, request } from '#lib/editor/request.ts';
	import { penceToPounds, poundsToPence, pricesProblem } from '#lib/prices.ts';
	import { SELLING_BLOCK_MESSAGES, type SellingBlock } from '#lib/selling.ts';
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
		photoPricePence: number | null;
		albumPricePence: number | null;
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
		/** What stops the photographer selling (step 27); null when they can. */
		sellingBlock: SellingBlock | null;
		/** Prices from Account → Selling, for an album that has none yet. */
		defaultPrices: { photoPricePence: number | null; albumPricePence: number | null };
		/** The price list has a size with a price (step 31). */
		hasPrintSizes: boolean;
		/** After a save, so the preview shows the change (hearts on or off). */
		onsaved?: () => void;
	};
	let {
		albumId,
		settings,
		publishedPath,
		sending,
		watermarks,
		sellingBlock,
		defaultPrices,
		hasPrintSizes,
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

	// Paid downloads (step 27). Prices are typed in pounds and saved, in pence, when a field
	// is left; the album starts from the default prices on Account → Selling.
	// svelte-ignore state_referenced_locally
	const startPhoto = settings.photoPricePence ?? defaultPrices.photoPricePence;
	// svelte-ignore state_referenced_locally
	const startAlbum =
		settings.photoPricePence === null ? defaultPrices.albumPricePence : settings.albumPricePence;
	let photoText = $state(penceToPounds(startPhoto));
	let albumText = $state(penceToPounds(startAlbum));
	let prices = $state({ photoPricePence: startPhoto, albumPricePence: startAlbum });
	let priceError = $state('');
	// svelte-ignore state_referenced_locally
	const wasPaid = settings.downloadMode === 'paid';
	// Selling stopped later: a paid album stays paid, but Paid cannot be chosen anew.
	const paidBlocked = $derived(!!sellingBlock && !wasPaid);
	// Selling turned off for the account (18 Dec 2026): no selling choices at all, except a
	// note on an album that was already selling (its settings are kept, paused).
	const sellingOff = $derived(sellingBlock === 'selling_off');

	function commitPrices() {
		const photo = poundsToPence(photoText);
		const album = poundsToPence(albumText);
		if (photo === undefined || album === undefined) {
			priceError = 'Enter prices in pounds, such as 3 or 4.50';
			return;
		}
		const problem = pricesProblem({ photoPricePence: photo, albumPricePence: album });
		if (problem) {
			priceError = problem.message;
			return;
		}
		priceError = '';
		prices = { photoPricePence: photo, albumPricePence: album };
	}
	const pricesReady = $derived(prices.photoPricePence !== null);

	// Print orders (step 31) need a priced size in the price list and nothing stopping selling.
	// An album that already has them keeps them if either changes later.
	// svelte-ignore state_referenced_locally
	const hadPrints = settings.printOrdersEnabled;
	const printsBlocked = $derived(!hadPrints && (!hasPrintSizes || !!sellingBlock));

	let first = true;
	$effect(() => {
		// Paid is saved once there is a price per photo; until then the rest still saves.
		const paidWaiting = downloads === 'paid' && !pricesReady;
		const body = {
			favouritesEnabled: favourites === 'on',
			printOrdersEnabled: prints === 'on',
			watermarkId: watermark || null,
			...(paidWaiting ? {} : { downloadMode: downloads }),
			...(downloads === 'paid' && !paidWaiting ? prices : {})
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
			(e: unknown) =>
				(status =
					e instanceof ApiError && e.issues.length
						? e.issues[0].message
						: e instanceof Error
							? e.message
							: 'Not saved.')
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
	options={sellingOff && !wasPaid
		? [
				{ value: 'free', label: 'Free' },
				{ value: 'off', label: 'Off' }
			]
		: [
				{ value: 'free', label: 'Free' },
				{ value: 'paid', label: 'Paid', disabled: paidBlocked },
				{ value: 'off', label: 'Off' }
			]}
	bind:value={downloads}
/>
{#if sellingOff && downloads === 'paid'}
	<p class="muted">
		Paused: selling is off, so clients see these photos to view only. Prices are kept for when you
		<a href={resolve('/(app)/account/selling')}>turn selling back on</a>.
	</p>
{:else if sellingOff}
	<!-- Nothing about selling. -->
{:else if paidBlocked && sellingBlock}
	<p class="muted">
		To sell downloads: {SELLING_BLOCK_MESSAGES[sellingBlock]}
		<a href={resolve('/(app)/account/selling')}>Selling settings</a>
	</p>
{:else if downloads === 'paid'}
	<div class="prices">
		<label class="field">
			<span>Price per photo (£)</span>
			<input
				inputmode="decimal"
				autocomplete="off"
				bind:value={photoText}
				onchange={commitPrices}
				aria-invalid={priceError ? 'true' : undefined}
				aria-describedby="price-hint"
			/>
		</label>
		<label class="field">
			<span>Whole album (£, optional)</span>
			<input
				inputmode="decimal"
				autocomplete="off"
				bind:value={albumText}
				onchange={commitPrices}
				aria-invalid={priceError ? 'true' : undefined}
				aria-describedby="price-hint"
			/>
		</label>
	</div>
	<p class="muted" id="price-hint" class:error={priceError}>
		{#if priceError}
			{priceError}
		{:else if !pricesReady}
			Enter a price per photo to turn on paid downloads.
		{:else if sellingBlock}
			Clients can't buy right now. {SELLING_BLOCK_MESSAGES[sellingBlock]}
		{:else}
			Clients add photos to a basket and pay you. From 30p; no commission.
		{/if}
	</p>
{/if}
{#if !sellingOff || hadPrints}
	<Choice
		legend="Print orders"
		options={[
			{ value: 'on', label: 'On', disabled: printsBlocked },
			{ value: 'off', label: 'Off' }
		]}
		bind:value={prints}
	/>
{/if}
{#if sellingOff && prints === 'on'}
	<p class="muted">
		Paused: selling is off, so clients can't order prints until you turn it back on.
	</p>
{:else if sellingOff}
	<!-- Nothing about selling. -->
{:else if printsBlocked && !hasPrintSizes}
	<p class="muted">
		To take print orders, add your sizes and prices:
		<a href={resolve('/(app)/account/price-list')}>Price list</a>
	</p>
{:else if printsBlocked && sellingBlock}
	<p class="muted">
		To take print orders: {SELLING_BLOCK_MESSAGES[sellingBlock]}
		<a href={resolve('/(app)/account/selling')}>Selling settings</a>
	</p>
{:else if prints === 'on'}
	<p class="muted">
		Clients choose sizes from your
		<a href={resolve('/(app)/account/price-list')}>price list</a>. Ordering in the gallery arrives
		in the next update.
	</p>
{/if}
<div class="field">
	<label for="watermark">Watermark</label>
	<select id="watermark" bind:value={watermark} aria-describedby="watermark-hint">
		<option value="">None</option>
		{#each watermarks as w (w.id)}<option value={w.id}>{w.name}</option>{/each}
	</select>
	<p class="muted" id="watermark-hint">
		{#if watermark && downloads === 'free'}
			Downloads are free, so clients can still download the clean originals.
		{:else if watermark && downloads === 'paid'}
			Clients see only watermarked photos. Buying a photo unlocks its clean download.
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
	.prices {
		display: flex;
		flex-wrap: wrap;
		gap: 12px 16px;
	}
	.prices .field {
		flex: 1 1 180px;
	}
	.prices input {
		box-sizing: border-box;
		width: 100%;
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.prices input[aria-invalid='true'] {
		border-color: var(--danger, #b3261e);
	}
	.muted.error {
		color: var(--danger, #b3261e);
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
