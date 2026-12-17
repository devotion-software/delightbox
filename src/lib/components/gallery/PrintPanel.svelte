<script lang="ts">
	import type { Basket, PrintPrices } from '#lib/gallery/basket.svelte.ts';
	import type { ClientPhoto } from '#lib/gallery/photos.svelte.ts';
	import {
		cropPpi,
		fullCrop,
		MAX_QUANTITY,
		orientationOf,
		SOFT_PPI,
		sizeText,
		zoomCrop,
		zoomOf,
		type Crop,
		type Orientation,
		type PrintLine
	} from '#lib/price-list.ts';
	import { formatPrice } from '#lib/prices.ts';
	import CropFrame from './CropFrame.svelte';

	// Ordering a print of one photo (step 32): product, size, crop and quantity, then into the
	// basket. Also changes a print already in the basket. In the gallery's own colours.

	type Props = {
		style: string;
		prices: PrintPrices;
		basket: Basket;
		/** After a print is added or changed, with what to tell the client. */
		ondone?: (message: string) => void;
	};
	let { style, prices, basket, ondone = () => {} }: Props = $props();

	let dialog = $state<HTMLDialogElement>();
	let photo = $state<ClientPhoto | null>(null);
	/** The basket line being changed; null for a new print. */
	let editing = $state<string | null>(null);
	let productId = $state('');
	let sizeId = $state('');
	let orientation = $state<Orientation>('landscape');
	let crop = $state<Crop>({ x: 0, y: 0, w: 1, h: 1 });
	let quantity = $state(1);
	let full = $state<Crop>({ x: 0, y: 0, w: 1, h: 1 });

	const product = $derived(prices.products.find((p) => p.id === productId) ?? prices.products[0]);
	const size = $derived(product?.sizes.find((s) => s.id === sizeId) ?? product?.sizes[0]);

	function reset() {
		if (!photo || !size) return;
		full = fullCrop(photo, size, orientation);
		crop = full;
	}

	/** Opens for a new print of this photo, or to change a print in the basket. */
	export function open(p: ClientPhoto, line: PrintLine | null = null) {
		photo = p;
		editing = line?.id ?? null;
		const found = line
			? prices.products.find((pr) => pr.sizes.some((s) => s.id === line.sizeId))
			: undefined;
		productId = found?.id ?? prices.products[0]?.id ?? '';
		sizeId = line && found ? line.sizeId : (prices.products[0]?.sizes[0]?.id ?? '');
		quantity = line?.quantity ?? 1;
		if (line && found) {
			orientation = line.crop.w * p.width >= line.crop.h * p.height ? 'landscape' : 'portrait';
			full = fullCrop(p, size, orientation);
			crop = line.crop;
		} else {
			orientation = orientationOf(p);
			reset();
		}
		dialog?.showModal();
	}

	function chooseProduct(id: string) {
		productId = id;
		sizeId = product?.sizes[0]?.id ?? '';
		reset();
	}

	function chooseSize(id: string) {
		sizeId = id;
		reset();
	}

	function turn() {
		orientation = orientation === 'landscape' ? 'portrait' : 'landscape';
		reset();
	}

	const ppi = $derived(photo && size ? cropPpi(photo, crop, size) : Infinity);
	const zoom = $derived(zoomOf(crop, full));

	function setQuantity(n: number) {
		quantity = Math.min(MAX_QUANTITY, Math.max(1, Math.round(n) || 1));
	}

	function save(e: SubmitEvent) {
		e.preventDefault();
		if (!photo || !size) return;
		const what = `${quantity} × ${sizeText(size)}`;
		if (editing) {
			basket.updatePrint(editing, { sizeId: size.id, quantity, crop });
			ondone(`Print changed: ${what}.`);
		} else if (basket.addPrint({ photoId: photo.id, sizeId: size.id, quantity, crop })) {
			ondone(`Added to your basket: ${what}.`);
		} else {
			ondone('Your basket holds as many prints as it can. Check out, then order more.');
		}
		dialog?.close();
	}
</script>

<dialog bind:this={dialog} {style} aria-labelledby="print-title" closedby="any">
	{#if photo && product && size}
		<form onsubmit={save}>
			<h2 id="print-title">{editing ? 'Change print' : 'Order a print'}</h2>
			<p class="muted file">{photo.filename}</p>

			{#if prices.products.length > 1}
				<fieldset>
					<legend>Product</legend>
					<div class="chips">
						{#each prices.products as p (p.id)}
							<label class="chip" class:on={p.id === product.id}>
								<input
									type="radio"
									name="product"
									value={p.id}
									checked={p.id === product.id}
									onchange={() => chooseProduct(p.id)}
								/>
								{p.name}
							</label>
						{/each}
					</div>
				</fieldset>
			{/if}

			<fieldset>
				<legend>Size</legend>
				<div class="chips">
					{#each product.sizes as s (s.id)}
						<label class="chip" class:on={s.id === size.id}>
							<input
								type="radio"
								name="size"
								value={s.id}
								checked={s.id === size.id}
								onchange={() => chooseSize(s.id)}
							/>
							{sizeText(s)} · {formatPrice(s.pricePence!)}
						</label>
					{/each}
				</div>
			</fieldset>

			<div class="crop">
				<CropFrame
					src={photo.previewUrl ?? ''}
					{photo}
					bind:crop
					{full}
					label={photo.filename}
					describedby="crop-help"
				/>
				<p class="muted" id="crop-help">
					Drag to move the crop, pinch or scroll to zoom. With a keyboard: arrow keys move, + and −
					zoom.
				</p>
				<div class="tools">
					<button type="button" onclick={turn}>
						{orientation === 'landscape' ? 'Make portrait' : 'Make landscape'}
					</button>
					<button
						type="button"
						onclick={() => (crop = zoomCrop(crop, 1 / 1.25, full))}
						disabled={zoom <= 1.001}
					>
						Zoom out
					</button>
					<button type="button" onclick={() => (crop = zoomCrop(crop, 1.25, full))}>
						Zoom in
					</button>
				</div>
				{#if ppi < SOFT_PPI}
					<p class="warning" role="status">
						This photo may look soft at this size. A smaller size, or less zoom, will look sharper.
					</p>
				{/if}
			</div>

			<div class="quantity">
				<label for="print-quantity">Quantity</label>
				<div class="stepper">
					<button
						type="button"
						aria-label="One fewer"
						disabled={quantity <= 1}
						onclick={() => setQuantity(quantity - 1)}
					>
						−
					</button>
					<input
						id="print-quantity"
						type="number"
						inputmode="numeric"
						min="1"
						max={MAX_QUANTITY}
						value={quantity}
						onchange={(e) => setQuantity(Number(e.currentTarget.value))}
					/>
					<button
						type="button"
						aria-label="One more"
						disabled={quantity >= MAX_QUANTITY}
						onclick={() => setQuantity(quantity + 1)}
					>
						+
					</button>
				</div>
			</div>

			<p class="muted">
				Postage is {prices.postagePence ? formatPrice(prices.postagePence) : 'free'}, once per
				order. UK addresses only.
			</p>

			<div class="actions">
				<button type="submit" class="primary">
					{editing ? 'Save' : 'Add to basket'} · {formatPrice(size.pricePence! * quantity)}
				</button>
				<button type="button" onclick={() => dialog?.close()}>Cancel</button>
			</div>
		</form>
	{/if}
</dialog>

<style>
	dialog {
		box-sizing: border-box;
		width: min(640px, calc(100vw - 32px));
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
		background: rgb(0 0 0 / 0.6);
	}
	form {
		display: grid;
		gap: 16px;
	}
	h2 {
		margin: 0;
		font-family: var(--g-heading);
		font-size: 24px;
		font-weight: 400;
	}
	p {
		margin: 0;
	}
	.file {
		margin-top: -12px;
		overflow-wrap: anywhere;
	}
	.muted {
		color: var(--g-muted);
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	legend {
		margin-bottom: 8px;
		padding: 0;
		font-weight: 600;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		position: relative;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--g-line);
		border-radius: 999px;
		cursor: pointer;
	}
	.chip.on {
		border-color: var(--g-fg);
		background: var(--g-fg);
		color: var(--g-bg);
	}
	.chip input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.chip:has(input:focus-visible) {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
	.crop {
		display: grid;
		gap: 8px;
	}
	.tools,
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.actions {
		justify-content: flex-end;
	}
	.warning {
		padding: 10px 14px;
		border: 1px solid var(--g-fg);
		border-radius: min(var(--g-radius), 10px);
		font-weight: 600;
	}
	.quantity {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
	}
	.quantity label {
		font-weight: 600;
	}
	.stepper {
		display: flex;
		gap: 4px;
	}
	.stepper button {
		width: 44px;
		padding: 0;
	}
	.stepper input {
		box-sizing: border-box;
		width: 64px;
		min-height: 44px;
		border: 1px solid var(--g-muted);
		border-radius: min(var(--g-radius), 10px);
		background: var(--g-bg);
		color: var(--g-fg);
		font: inherit;
		text-align: center;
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
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button:focus-visible,
	input:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
	.primary {
		border-color: var(--g-fg);
		background: var(--g-fg);
		color: var(--g-bg);
		font-weight: 600;
	}

	/* Phones: the whole screen. */
	@media (max-width: 600px) {
		dialog {
			width: 100vw;
			max-width: 100vw;
			height: 100dvh;
			max-height: 100dvh;
			margin: 0;
			padding: 16px;
			border: 0;
			border-radius: 0;
		}
		.crop {
			--crop-height: 40dvh;
		}
	}
</style>
