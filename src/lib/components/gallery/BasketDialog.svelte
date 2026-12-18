<script lang="ts">
	import { goto } from '$app/navigation';
	import type { Basket, PrintPrices } from '#lib/gallery/basket.svelte.ts';
	import { sizeText, type PrintLine } from '#lib/price-list.ts';
	import { rememberOrder } from '#lib/gallery/orders.ts';
	import type { Purchases } from '#lib/gallery/purchases.svelte.ts';
	import type { Favourites } from '#lib/gallery/favourites.svelte.ts';
	import type { ClientPhoto } from '#lib/gallery/photos.svelte.ts';
	import { formatPrice } from '#lib/prices.ts';
	import { plural } from '#lib/format.ts';
	import FileTile from '../FileTile.svelte';

	// The client's basket (step 27): the photos chosen, or the whole album, and prints with
	// their crops and postage (step 32), with prices and the total, then checkout (step 28):
	// email and name, and Stripe's page or the order page. In the gallery's own colours.

	type Props = {
		/** The gallery's colour and font variables. */
		style: string;
		basket: Basket;
		photos: ClientPhoto[];
		albumPricePence: number | null;
		favourites?: Favourites | null;
		/** The gallery's key, for placing the order. */
		galleryKey: string;
		/** Paid by card on Stripe's page; otherwise the order waits for payment. */
		online: boolean;
		/** Orders this browser placed here. */
		purchases?: Purchases | null;
		/** Prints (step 32): sizes on sale and postage; null when prints are off. */
		printPrices?: PrintPrices | null;
		/** Whether downloads are for sale here (not only prints). */
		sellsDownloads?: boolean;
		/** Opens the print panel to change a print. */
		onchangeprint?: (line: PrintLine, photo: ClientPhoto) => void;
	};
	let {
		style,
		basket,
		photos,
		albumPricePence,
		favourites = null,
		galleryKey,
		online,
		purchases = null,
		printPrices = null,
		sellsDownloads = true,
		onchangeprint = () => {}
	}: Props = $props();

	let checkingOut = $state(false);
	let email = $state('');
	let name = $state('');
	// Where to post prints, asked here only when payment is not online (Stripe asks otherwise).
	// The name follows the buyer's until changed.
	let shipName = $state<string | null>(null);
	let address = $state({ line1: '', line2: '', city: '', county: '', postcode: '' });
	let fieldErrors = $state<Record<string, string>>({});
	let error = $state('');
	let busy = $state(false);

	async function placeOrder(event: SubmitEvent) {
		event.preventDefault();
		error = '';
		fieldErrors = {};
		busy = true;
		try {
			const res = await fetch(`/api/v1/galleries/${galleryKey}/orders`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					photoIds: basket.wholeAlbum ? [] : [...basket.photoIds],
					wholeAlbum: basket.wholeAlbum,
					email: email.trim(),
					name: name.trim(),
					...(hasPrints
						? {
								prints: basket.prints,
								...(online
									? {}
									: {
											shipping: {
												name: (shipName ?? name).trim(),
												...address
											}
										})
							}
						: {})
				})
			});
			const body = (await res.json().catch(() => ({}))) as {
				token?: string;
				number?: number;
				orderPath?: string;
				payUrl?: string | null;
				message?: string;
				issues?: { message: string; path?: (string | number)[] }[];
			};
			if (res.status === 429) error = 'Too many tries. Please wait a few minutes.';
			else if (!res.ok || !body.token || !body.orderPath) {
				for (const issue of body.issues ?? []) {
					const field = issue.path?.[0] === 'shipping' ? issue.path[1] : null;
					if (typeof field === 'string' && ADDRESS_FIELDS.includes(field))
						fieldErrors[field] ??= issue.message;
				}
				error = Object.keys(fieldErrors).length
					? 'Check the address for your prints.'
					: (body.issues?.[0]?.message ??
						body.message ??
						'The order was not placed. Please try again.');
				// A print no longer offered as it was: the basket shows what changed.
				if (body.issues?.some((i) => i.path?.[0] === 'prints')) void basket.refresh();
			} else {
				rememberOrder(galleryKey, { token: body.token, number: body.number ?? 0 });
				basket.clear();
				if (body.payUrl) location.assign(body.payUrl);
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- the order page the server named
				else await goto(body.orderPath);
				return;
			}
		} catch {
			error = 'Could not reach the server. Check your connection and try again.';
		}
		busy = false;
	}

	const ADDRESS_FIELDS = ['name', 'line1', 'line2', 'city', 'county', 'postcode'];

	let dialog = $state<HTMLDialogElement>();

	export function open() {
		dialog?.showModal();
		// Takes out photos no longer in the gallery.
		void basket.refresh();
	}

	const byId = $derived(new Map(photos.map((p) => [p.id, p])));
	// Only files that can be downloaded, and printed (18 Dec 2026: set per file).
	const quote = $derived(basket.quote(photos.filter((p) => p.downloadable).map((p) => p.id)));
	const printQuote = $derived(
		printPrices ? basket.printQuote(photos.filter((p) => p.printable)) : null
	);
	const total = $derived(quote.totalPence + (printQuote?.totalPence ?? 0));
	const hasDownloads = $derived(basket.wholeAlbum || quote.lines.length > 0);
	const hasPrints = $derived((printQuote?.lines.length ?? 0) > 0);
	const favouritesToAdd = $derived(
		favourites && !basket.wholeAlbum
			? photos.filter((p) => p.downloadable && favourites.has(p.id) && !basket.photoIds.has(p.id))
			: []
	);
</script>

{#snippet field(
	key: string,
	label: string,
	autocomplete: AutoFill,
	maxlength: number,
	required = false
)}
	<label>
		<span>{label}</span>
		{#if key === 'name'}
			<input
				{autocomplete}
				{maxlength}
				{required}
				aria-invalid={!!fieldErrors[key]}
				aria-describedby={fieldErrors[key] ? `ship-${key}-error` : undefined}
				bind:value={() => shipName ?? name, (v) => (shipName = v)}
			/>
		{:else}
			<input
				{autocomplete}
				{maxlength}
				{required}
				aria-invalid={!!fieldErrors[key]}
				aria-describedby={fieldErrors[key] ? `ship-${key}-error` : undefined}
				bind:value={address[key as keyof typeof address]}
			/>
		{/if}
		{#if fieldErrors[key]}
			<span class="field-error" id="ship-{key}-error">{fieldErrors[key]}</span>
		{/if}
	</label>
{/snippet}

<dialog bind:this={dialog} {style} aria-labelledby="basket-title" closedby="any">
	<h2 id="basket-title">Your basket</h2>

	{#if hasDownloads && hasPrints}<h3>Downloads</h3>{/if}
	{#if basket.wholeAlbum && albumPricePence !== null}
		<div class="line whole">
			<span class="name">
				The whole album <span class="muted">({plural(photos.length, 'photo')})</span>
			</span>
			<span class="price">{formatPrice(albumPricePence)}</span>
		</div>
		<button type="button" class="link" onclick={() => basket.setWholeAlbum(false)}>
			Choose single photos instead
		</button>
	{:else if quote.lines.length === 0}
		{#if !hasPrints}
			<p class="muted">
				Your basket is empty. Open a photo and choose {sellsDownloads && printPrices
					? 'Add to basket or Order a print'
					: printPrices
						? 'Order a print'
						: 'Add to basket'}.
			</p>
		{/if}
	{:else}
		<ul>
			{#each quote.lines as line (line.kind === 'photo' ? line.photoId : 'album')}
				{#if line.kind === 'photo'}
					{@const photo = byId.get(line.photoId)}
					<li class="line">
						{#if photo?.thumbUrl}<img src={photo.thumbUrl} alt="" width="56" height="56" />
						{:else if photo}<span class="file">
								<FileTile filename={photo.filename} showName={false} />
							</span>
						{/if}
						<span class="name">{photo?.filename ?? 'Photo'}</span>
						<span class="price">{formatPrice(line.pence)}</span>
						<button type="button" class="remove" onclick={() => basket.remove(line.photoId)}>
							Remove<span class="visually-hidden"> {photo?.filename ?? 'photo'}</span>
						</button>
					</li>
				{/if}
			{/each}
		</ul>
	{/if}

	{#if printQuote && hasPrints}
		{#if hasDownloads}<h3>Prints</h3>{/if}
		<ul>
			{#each printQuote.lines as line (line.id)}
				{@const photo = byId.get(line.photoId)}
				<li class="line print">
					{#if photo}
						<span
							class="crop-thumb"
							style:aspect-ratio="{line.crop.w * photo.width} / {line.crop.h * photo.height}"
						>
							<img
								src={photo.thumbUrl}
								alt=""
								style:width="{100 / line.crop.w}%"
								style:left="{(-line.crop.x / line.crop.w) * 100}%"
								style:top="{(-line.crop.y / line.crop.h) * 100}%"
							/>
						</span>
					{/if}
					<span class="name">
						{line.productName}, {sizeText(line.size)}
						<span class="muted">
							{line.quantity > 1
								? `${line.quantity} × ${formatPrice(line.unitPence)} · `
								: ''}{photo?.filename ?? 'Photo'}
						</span>
					</span>
					<span class="price">{formatPrice(line.pence)}</span>
					<span class="line-tools">
						{#if photo}
							<button type="button" class="remove" onclick={() => onchangeprint(line, photo)}>
								Change<span class="visually-hidden">
									{sizeText(line.size)} print of {photo.filename}
								</span>
							</button>
						{/if}
						<button type="button" class="remove" onclick={() => basket.removePrint(line.id)}>
							Remove<span class="visually-hidden">
								{sizeText(line.size)} print of {photo?.filename ?? 'photo'}
							</span>
						</button>
					</span>
				</li>
			{/each}
		</ul>
		<div class="line postage">
			<span class="name">Postage <span class="muted">(UK)</span></span>
			<span class="price">
				{printQuote.postagePence ? formatPrice(printQuote.postagePence) : 'Free'}
			</span>
		</div>
	{/if}

	{#if quote.albumCheaper && albumPricePence !== null}
		<div class="hint">
			<p>
				The whole album is {formatPrice(albumPricePence)}, no more than these
				{plural(quote.lines.length, 'photo')}.
			</p>
			<button type="button" class="small" onclick={() => basket.setWholeAlbum(true)}>
				Get the whole album
			</button>
		</div>
	{/if}

	{#if favouritesToAdd.length}
		<button
			type="button"
			class="small"
			onclick={() => basket.addAll(favouritesToAdd.map((p) => p.id))}
		>
			Add your favourites ({favouritesToAdd.length})
		</button>
	{/if}

	<p class="status" role="status">{basket.message}</p>

	<div class="total">
		<span>Total</span>
		<strong>{formatPrice(total)}</strong>
	</div>
	{#if checkingOut && total > 0}
		<form class="checkout" onsubmit={placeOrder} novalidate>
			<label>
				<span>Email</span>
				<input type="email" autocomplete="email" maxlength="254" required bind:value={email} />
			</label>
			<label>
				<span>Name</span>
				<input autocomplete="name" maxlength="200" required bind:value={name} />
			</label>
			{#if hasPrints && !online}
				<fieldset>
					<legend>Post your prints to</legend>
					{@render field('name', "Recipient's name", 'shipping name', 200, true)}
					{@render field('line1', 'Address line 1', 'shipping address-line1', 200, true)}
					{@render field('line2', 'Address line 2 (optional)', 'shipping address-line2', 200)}
					{@render field('city', 'Town or city', 'shipping address-level2', 100, true)}
					{@render field('county', 'County (optional)', 'shipping address-level1', 100)}
					{@render field('postcode', 'Postcode', 'shipping postal-code', 10, true)}
					<p class="muted">UK addresses only.</p>
				</fieldset>
			{/if}
			<p class="muted">
				{#if online}
					You'll pay by card on Stripe's secure page{hasPrints
						? ', and give the address for your prints there'
						: ''}. Your order link is emailed to you.
				{:else if hasPrints}
					Next you'll see how to pay. Your prints are posted once payment arrives.
				{:else}
					Next you'll see how to pay. Your downloads unlock once payment arrives.
				{/if}
			</p>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<button type="submit" class="primary" disabled={busy}>
				{online ? `Pay ${formatPrice(total)}` : 'Place order'}
			</button>
		</form>
	{/if}

	{#if purchases?.orders.length}
		<div class="orders">
			<h3>Your orders</h3>
			<ul>
				{#each purchases.orders as o (o.token)}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the private order page -->
					<li><a href="/orders/{o.token}">Order #{o.number}</a></li>
				{/each}
			</ul>
		</div>
	{/if}

	<div class="actions">
		{#if !checkingOut && total > 0}
			<button type="button" class="primary" onclick={() => (checkingOut = true)}>Check out</button>
		{/if}
		<button type="button" onclick={() => dialog?.close()}>Close</button>
	</div>
</dialog>

<style>
	dialog {
		box-sizing: border-box;
		width: min(520px, calc(100vw - 32px));
		max-height: calc(100dvh - 32px);
		padding: 24px;
		border: 1px solid var(--g-line);
		border-radius: min(var(--g-radius), 12px);
		background: var(--g-bg);
		color: var(--g-fg);
		font-family: var(--g-body);
		font-size: 15px;
		line-height: 1.5;
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.5);
	}
	h2 {
		margin: 0 0 16px;
		font-family: var(--g-heading);
		font-size: 24px;
		font-weight: 400;
	}
	p {
		margin: 0 0 12px;
	}
	.muted {
		color: var(--g-muted);
	}
	ul {
		display: grid;
		gap: 8px;
		max-height: min(45vh, 420px);
		margin: 0 0 16px;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	.line {
		display: flex;
		gap: 12px;
		align-items: center;
		min-height: 56px;
	}
	.whole {
		margin-bottom: 8px;
	}
	h3 {
		margin: 0 0 8px;
		font-size: 15px;
	}
	.print {
		flex-wrap: wrap;
	}
	.crop-thumb {
		position: relative;
		flex: none;
		width: 56px;
		max-height: 84px;
		overflow: hidden;
		border-radius: min(var(--g-radius), 6px);
	}
	.line .crop-thumb img {
		position: absolute;
		width: auto;
		height: auto;
		max-width: none;
		border-radius: 0;
		object-fit: fill;
	}
	.line-tools {
		display: flex;
		gap: 8px;
		margin-left: auto;
	}
	.postage {
		min-height: 44px;
		margin-bottom: 8px;
	}
	.line img {
		flex: none;
		width: 56px;
		height: 56px;
		border-radius: min(var(--g-radius), 6px);
		object-fit: cover;
	}
	.line .file {
		flex: none;
		width: 56px;
		height: 56px;
	}
	.line .file :global(.file-tile) {
		padding: 4px;
		border-radius: min(var(--g-radius), 6px);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.price {
		white-space: nowrap;
	}
	.hint {
		margin: 0 0 16px;
		padding: 12px 16px;
		border: 1px solid var(--g-line);
		border-radius: min(var(--g-radius), 10px);
	}
	.hint p {
		margin-bottom: 8px;
	}
	.total {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		margin: 16px 0 4px;
		padding-top: 16px;
		border-top: 1px solid var(--g-line);
		font-size: 17px;
	}
	.status:empty {
		display: none;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		justify-content: flex-end;
		margin-top: 16px;
	}
	.checkout {
		display: grid;
		gap: 12px;
		margin-top: 16px;
	}
	.checkout label {
		display: grid;
		gap: 4px;
		font-weight: 600;
	}
	.checkout input {
		box-sizing: border-box;
		width: 100%;
		min-height: 48px;
		padding: 0 14px;
		border: 1px solid var(--g-muted);
		border-radius: min(var(--g-radius), 10px);
		background: var(--g-bg);
		color: var(--g-fg);
		font: inherit;
		font-weight: 400;
	}
	.checkout input:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
	.checkout p {
		margin: 0;
	}
	fieldset {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 12px;
		font-size: 1.1em;
		padding: 0;
		font-weight: 600;
	}
	.field-error {
		font-weight: 600;
	}
	.error {
		color: var(--g-fg);
		font-weight: 600;
	}
	.primary {
		border-color: var(--g-fg);
		background: var(--g-fg);
		color: var(--g-bg);
		font-weight: 600;
	}
	.primary:disabled {
		opacity: 0.6;
		cursor: progress;
	}
	.orders h3 {
		margin: 16px 0 4px;
		font-size: 15px;
	}
	.orders ul {
		margin: 0;
		max-height: none;
		gap: 0;
	}
	.orders a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--g-fg);
	}
	button {
		min-height: 44px;
		padding: 0 18px;
		border: 1px solid var(--g-line);
		border-radius: 999px;
		background: transparent;
		color: var(--g-fg);
		font: inherit;
		cursor: pointer;
	}
	.remove {
		flex: none;
		padding: 0 14px;
	}
	.link {
		min-height: 44px;
		padding: 0;
		border: 0;
		text-decoration: underline;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	button:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
</style>
