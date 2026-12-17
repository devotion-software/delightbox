<script lang="ts">
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { ApiError, request } from '#lib/editor/request.ts';
	import {
		MAX_PRODUCTS,
		MAX_SIZES_PER_PRODUCT,
		priceListInput,
		STARTER_PRODUCT,
		sizeText,
		tenthsText,
		textToTenths,
		type PriceList,
		type PriceListInput,
		type PrintUnit
	} from '#lib/price-list.ts';
	import { penceToPounds, poundsToPence } from '#lib/prices.ts';
	import type { PageProps } from './$types';

	// Account → Price list (step 31). Edited here, then saved as a whole through the API.

	let { data }: PageProps = $props();

	type SizeRow = {
		key: number;
		id?: string;
		label: string;
		unit: PrintUnit;
		width: string;
		height: string;
		price: string;
	};
	type ProductRow = { key: number; id?: string; name: string; sizes: SizeRow[] };

	let nextKey = 1;
	const key = () => nextKey++;

	function rowsOf(list: PriceList): ProductRow[] {
		return list.products.map((p) => ({
			key: key(),
			id: p.id,
			name: p.name,
			sizes: p.sizes.map((s) => ({
				key: key(),
				id: s.id,
				label: s.label,
				unit: s.unit,
				width: tenthsText(s.widthTenths),
				height: tenthsText(s.heightTenths),
				price: penceToPounds(s.pricePence)
			}))
		}));
	}

	// svelte-ignore state_referenced_locally
	let products = $state(rowsOf(data.priceList));
	// svelte-ignore state_referenced_locally
	let postage = $state(penceToPounds(data.priceList.postagePence));
	/** Field key ("p3", "s7-price", "postage") → what is wrong with it. */
	let errors = $state<Record<string, string>>({});
	let saving = $state(false);
	let notice = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);
	let dirty = $state(false);

	const changed = () => {
		dirty = true;
		notice = null;
	};

	function blankSize(unit: PrintUnit = 'in'): SizeRow {
		return { key: key(), label: '', unit, width: '', height: '', price: '' };
	}

	function addProduct() {
		products.push({ key: key(), name: '', sizes: [blankSize()] });
		changed();
	}

	function addStarter() {
		products.push({
			key: key(),
			name: STARTER_PRODUCT.name,
			sizes: STARTER_PRODUCT.sizes.map((s) => ({
				key: key(),
				label: s.label,
				unit: s.unit,
				width: tenthsText(s.widthTenths),
				height: tenthsText(s.heightTenths),
				price: ''
			}))
		});
		changed();
	}

	function move<T>(list: T[], i: number, by: -1 | 1) {
		const j = i + by;
		if (j < 0 || j >= list.length) return;
		[list[i], list[j]] = [list[j], list[i]];
		changed();
	}

	/** The form as the API wants it, or the problems with each field. */
	function build(): PriceListInput | null {
		const found: Record<string, string> = {};
		const postagePence = poundsToPence(postage);
		if (postagePence === undefined) found.postage = 'Enter postage in pounds, such as 3 or 0';
		const body = {
			postagePence: postagePence ?? 0,
			products: products.map((p) => ({
				...(p.id ? { id: p.id } : {}),
				name: p.name,
				sizes: p.sizes.map((s) => {
					const widthTenths = textToTenths(s.width);
					const heightTenths = textToTenths(s.height);
					const pricePence = poundsToPence(s.price);
					if (widthTenths === undefined || heightTenths === undefined)
						found[`s${s.key}-size`] = 'Enter the size as numbers, such as 10 and 8, or 29.7';
					if (pricePence === undefined)
						found[`s${s.key}-price`] = 'Enter the price in pounds, such as 12 or 12.50';
					return {
						...(s.id ? { id: s.id } : {}),
						label: s.label,
						unit: s.unit,
						widthTenths: widthTenths ?? 0,
						heightTenths: heightTenths ?? 0,
						pricePence: pricePence ?? null
					};
				})
			}))
		};
		// The same rules the server applies, so most problems show beside their field.
		const result = priceListInput.safeParse(body);
		if (!result.success)
			for (const issue of result.error.issues) {
				const field = fieldOf(issue.path);
				if (!(field in found)) found[field] = issue.message;
			}
		errors = found;
		return Object.keys(found).length ? null : body;
	}

	/** Which field an issue's path (as the API reports it) is about. */
	function fieldOf(path: PropertyKey[]): string {
		if (path[0] === 'postagePence') return 'postage';
		const p = typeof path[1] === 'number' ? products[path[1]] : undefined;
		if (!p) return 'list';
		if (path[2] !== 'sizes') return `p${p.key}`;
		const s = typeof path[3] === 'number' ? p.sizes[path[3]] : undefined;
		if (!s) return `p${p.key}`;
		if (path[4] === 'pricePence') return `s${s.key}-price`;
		if (path[4] === 'label') return `s${s.key}-label`;
		return `s${s.key}-size`;
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		notice = null;
		const body = build();
		if (!body) {
			notice = { kind: 'error', text: 'Some fields need changing before this can be saved.' };
			return;
		}
		saving = true;
		try {
			const res = await request<{ priceList: PriceList }>('PUT', '/me/price-list', body);
			products = rowsOf(res.priceList);
			postage = penceToPounds(res.priceList.postagePence);
			dirty = false;
			notice = { kind: 'ok', text: 'Saved.' };
		} catch (err) {
			if (err instanceof ApiError && err.issues.length) {
				errors = Object.fromEntries(err.issues.map((i) => [fieldOf(i.path), i.message]));
				notice = { kind: 'error', text: 'Some fields need changing before this can be saved.' };
			} else
				notice = {
					kind: 'error',
					text: err instanceof Error ? err.message : 'Not saved. Please try again.'
				};
		} finally {
			saving = false;
		}
	}

	/** "10 × 8 in" for a row, once its measurements read as numbers. */
	function preview(s: SizeRow) {
		const w = textToTenths(s.width);
		const h = textToTenths(s.height);
		return w && h ? sizeText({ label: '', unit: s.unit, widthTenths: w, heightTenths: h }) : '';
	}

	const err = (field: string) => errors[field];
	const described = (field: string) => (errors[field] ? `${field}-error` : undefined);
</script>

<svelte:head><title>Price list · {data.appName}</title></svelte:head>

<form class="page" onsubmit={save} novalidate>
	<h1>Price list</h1>
	<p class="muted">
		The prints clients can order, and what they cost. You print and post them yourself, so set
		prices that cover both; {data.appName} takes no commission. Turn print orders on for each album in
		its design steps.
	</p>

	{#if err('list')}<Notice kind="error"><p>{err('list')}</p></Notice>{/if}

	{#if products.length === 0}
		<div class="empty">
			<p><strong>No prints yet.</strong></p>
			<p class="muted">
				Start with common sizes (6 × 4, 7 × 5, 10 × 8 and A4) and add your prices, or add your own.
			</p>
			<div class="row">
				<Button variant="primary" onclick={addStarter}>Start with common sizes</Button>
				<Button onclick={addProduct}>Add a product</Button>
			</div>
		</div>
	{/if}

	{#each products as product, pi (product.key)}
		<fieldset class="product" aria-labelledby="p{product.key}-legend">
			<legend id="p{product.key}-legend" class="visually-hidden">
				{product.name || `Product ${pi + 1}`}
			</legend>
			<div class="product-head">
				<label class="field grow">
					<span>Product</span>
					<input
						bind:value={product.name}
						oninput={changed}
						maxlength="80"
						placeholder="Such as Lustre print or Canvas"
						aria-invalid={err(`p${product.key}`) ? 'true' : undefined}
						aria-describedby={described(`p${product.key}`)}
					/>
				</label>
				<div class="tools">
					<button
						type="button"
						class="icon"
						disabled={pi === 0}
						onclick={() => move(products, pi, -1)}
						aria-label="Move {product.name || 'product'} up"
					>
						↑
					</button>
					<button
						type="button"
						class="icon"
						disabled={pi === products.length - 1}
						onclick={() => move(products, pi, 1)}
						aria-label="Move {product.name || 'product'} down"
					>
						↓
					</button>
					<button
						type="button"
						class="icon danger"
						onclick={() => {
							products.splice(pi, 1);
							changed();
						}}
						aria-label="Remove {product.name || 'product'}"
					>
						✕
					</button>
				</div>
			</div>
			{#if err(`p${product.key}`)}
				<p class="error" id="p{product.key}-error">{err(`p${product.key}`)}</p>
			{/if}

			<ul class="sizes">
				{#each product.sizes as size, si (size.key)}
					{@const sizeErr = err(`s${size.key}-size`)}
					{@const priceErr = err(`s${size.key}-price`)}
					{@const labelErr = err(`s${size.key}-label`)}
					<li class="size">
						<div class="size-fields">
							<label class="field measure">
								<span>Width</span>
								<input
									bind:value={size.width}
									oninput={changed}
									inputmode="decimal"
									autocomplete="off"
									aria-invalid={sizeErr ? 'true' : undefined}
									aria-describedby={described(`s${size.key}-size`)}
								/>
							</label>
							<span class="times" aria-hidden="true">×</span>
							<label class="field measure">
								<span>Height</span>
								<input
									bind:value={size.height}
									oninput={changed}
									inputmode="decimal"
									autocomplete="off"
									aria-invalid={sizeErr ? 'true' : undefined}
									aria-describedby={described(`s${size.key}-size`)}
								/>
							</label>
							<label class="field unit">
								<span>Unit</span>
								<select bind:value={size.unit} onchange={changed}>
									<option value="in">in</option>
									<option value="cm">cm</option>
								</select>
							</label>
							<label class="field name">
								<span>Name (optional)</span>
								<input
									bind:value={size.label}
									oninput={changed}
									maxlength="40"
									placeholder="Such as A4"
									aria-invalid={labelErr ? 'true' : undefined}
									aria-describedby={described(`s${size.key}-label`)}
								/>
							</label>
							<label class="field price">
								<span>Price (£)</span>
								<input
									bind:value={size.price}
									oninput={changed}
									inputmode="decimal"
									autocomplete="off"
									aria-invalid={priceErr ? 'true' : undefined}
									aria-describedby={described(`s${size.key}-price`)}
								/>
							</label>
						</div>
						<div class="tools">
							<button
								type="button"
								class="icon"
								disabled={si === 0}
								onclick={() => move(product.sizes, si, -1)}
								aria-label="Move {preview(size) || 'size'} up"
							>
								↑
							</button>
							<button
								type="button"
								class="icon"
								disabled={si === product.sizes.length - 1}
								onclick={() => move(product.sizes, si, 1)}
								aria-label="Move {preview(size) || 'size'} down"
							>
								↓
							</button>
							<button
								type="button"
								class="icon danger"
								onclick={() => {
									product.sizes.splice(si, 1);
									changed();
								}}
								aria-label="Remove {preview(size) || 'size'}"
							>
								✕
							</button>
						</div>
						{#if sizeErr}<p class="error" id="s{size.key}-size-error">{sizeErr}</p>{/if}
						{#if labelErr}<p class="error" id="s{size.key}-label-error">{labelErr}</p>{/if}
						{#if priceErr}<p class="error" id="s{size.key}-price-error">{priceErr}</p>{/if}
					</li>
				{/each}
			</ul>
			{#if product.sizes.length < MAX_SIZES_PER_PRODUCT}
				<div>
					<Button
						onclick={() => {
							product.sizes.push(blankSize(product.sizes.at(-1)?.unit));
							changed();
						}}
					>
						Add a size
					</Button>
				</div>
			{/if}
		</fieldset>
	{/each}

	{#if products.length > 0 && products.length < MAX_PRODUCTS}
		<div><Button onclick={addProduct}>Add a product</Button></div>
	{/if}

	<section class="postage" aria-labelledby="postage-heading">
		<h2 id="postage-heading">Postage</h2>
		<label class="field">
			<span>Per order (£)</span>
			<span class="muted" id="postage-hint">
				Added once to each order with prints. UK addresses only. 0 for free postage.
			</span>
			<input
				bind:value={postage}
				oninput={changed}
				inputmode="decimal"
				autocomplete="off"
				aria-invalid={err('postage') ? 'true' : undefined}
				aria-describedby={err('postage') ? 'postage-hint postage-error' : 'postage-hint'}
			/>
		</label>
		{#if err('postage')}<p class="error" id="postage-error">{err('postage')}</p>{/if}
	</section>

	<div class="save">
		{#if notice}<Notice kind={notice.kind}><p>{notice.text}</p></Notice>{/if}
		<p class="muted">
			Sizes without a price are not for sale. Changing or removing a size never changes orders
			already placed.
		</p>
		<div class="row">
			<Button type="submit" variant="primary" busy={saving}>Save price list</Button>
			{#if dirty}<span class="muted" role="status">Unsaved changes</span>{/if}
		</div>
	</div>
</form>

<style>
	.page {
		max-width: 760px;
		display: grid;
		gap: 16px;
	}
	.page > :global(*) {
		margin: 0;
	}
	.muted {
		color: var(--muted);
	}
	h2 {
		margin: 0;
	}
	.empty {
		display: grid;
		gap: 8px;
		padding: 20px;
		border: 1px dashed var(--line);
		border-radius: 12px;
	}
	.empty p {
		margin: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 16px;
	}
	.product {
		margin: 0;
		padding: 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
		display: grid;
		gap: 12px;
		min-width: 0;
	}
	.product-head {
		display: flex;
		align-items: flex-end;
		gap: 12px;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.field {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.field > span:first-child {
		font-weight: 600;
		font-size: 0.875rem;
	}
	input,
	select {
		box-sizing: border-box;
		width: 100%;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	input[aria-invalid='true'] {
		border-color: var(--danger);
	}
	.sizes {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 12px;
	}
	.size {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 4px 12px;
		align-items: end;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.size .error {
		grid-column: 1 / -1;
	}
	.size-fields {
		display: grid;
		grid-template-columns: 72px auto 72px 72px minmax(96px, 1fr) 104px;
		gap: 8px;
		align-items: end;
		min-width: 0;
	}
	.times {
		padding-bottom: 12px;
		color: var(--muted);
	}
	.tools {
		display: flex;
		gap: 4px;
	}
	.icon {
		width: 44px;
		height: 44px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: none;
		color: var(--fg);
		font: inherit;
		cursor: pointer;
	}
	.icon:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.icon.danger {
		color: var(--danger);
	}
	.error {
		margin: 0;
		color: var(--danger);
		font-size: 0.875rem;
	}
	.postage {
		display: grid;
		gap: 8px;
		max-width: 320px;
	}
	.postage .error {
		margin: 0;
	}
	.save {
		display: grid;
		gap: 12px;
	}
	.save p {
		margin: 0;
	}

	/* Phones: each size's fields wrap onto two lines, tools on their own. */
	@media (max-width: 700px) {
		.size {
			grid-template-columns: 1fr;
		}
		.size-fields {
			grid-template-columns: 1fr auto 1fr 76px;
		}
		.size-fields .name {
			grid-column: 1 / 4;
		}
		.size-fields .price {
			grid-column: 4 / 5;
			grid-row: 2;
		}
		.size-fields .name {
			grid-row: 2;
		}
		.size .tools {
			justify-content: flex-end;
		}
	}
</style>
