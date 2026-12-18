<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '#lib/components/admin/Button.svelte';
	import Dialog from '#lib/components/admin/Dialog.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { plural } from '#lib/format.ts';
	import { ORDER_STATUS, addressLines, trackingHref } from '#lib/orders.ts';
	import CropThumb from '#lib/components/CropThumb.svelte';
	import { sizeText } from '#lib/price-list.ts';
	import { formatPrice } from '#lib/prices.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	type Order = (typeof data.orders)[number];

	const COLUMNS = [
		{ status: 'awaiting_payment', name: 'Awaiting payment' },
		{ status: 'paid', name: 'Paid' },
		{ status: 'in_progress', name: 'In progress' },
		{ status: 'sent', name: 'Sent' }
	] as const;

	const closed = $derived(
		data.orders.filter((o) => o.status === 'refunded' || o.status === 'cancelled')
	);
	const selected = $derived(data.orders.find((o) => o.id === data.selected) ?? null);

	let busy = $state('');
	let error = $state('');
	let notice = $state('');
	let confirmRefund = $state(false);
	// Marking prints sent (step 34): the form, and the tracking typed.
	let sending = $state(false);
	let editingTracking = $state(false);
	let tracking = $state('');

	const what = (o: Order) => {
		const parts = [];
		if (o.wholeAlbum) parts.push('Whole album');
		else if (o.items.length) parts.push(plural(o.items.length, 'photo'));
		if (o.printCopies) parts.push(plural(o.printCopies, 'print'));
		return `${parts.join(' + ')} · ${o.album}`;
	};
	const day = (d: Date | string | null) =>
		d
			? new Date(d).toLocaleDateString('en-GB', {
					day: 'numeric',
					month: 'short',
					year: 'numeric',
					timeZone: 'Europe/London'
				})
			: '';
	const paidOnline = (o: Order) => o.payment === 'online';
	const paidNotice = (o: Order) =>
		o.printCopies
			? `Order #${o.number} is paid. Start on the prints when you're ready.`
			: `Order #${o.number} is paid. The buyer can download their photos.`;
	const startedNotice = (o: Order) =>
		`Order #${o.number} is in progress. ${o.buyer.name} has been told.`;

	function open(o: Order) {
		error = '';
		notice = '';
		confirmRefund = false;
		sending = false;
		editingTracking = false;
		tracking = '';
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- the resolved page with its query
		void goto(`${resolve('/(app)/orders')}?order=${o.id}`, { reset: false });
	}

	function closeDetail() {
		if (page.url.searchParams.has('order'))
			void goto(resolve('/(app)/orders'), { reset: false, replace: true });
	}

	async function act(
		o: Order,
		action: 'mark-paid' | 'cancel' | 'refund' | 'link' | 'start' | 'send' | 'tracking',
		done: string,
		body?: object
	) {
		busy = `${o.id}:${action}`;
		error = '';
		notice = '';
		try {
			const res = await fetch(
				action === 'tracking' ? `/api/v1/me/orders/${o.id}` : `/api/v1/me/orders/${o.id}/${action}`,
				{
					method: action === 'tracking' ? 'PATCH' : 'POST',
					...(body
						? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
						: {})
				}
			);
			if (res.ok) {
				notice = done;
				confirmRefund = false;
				sending = false;
				editingTracking = false;
				await invalidateAll();
			} else {
				const answer = (await res.json().catch(() => ({}))) as {
					message?: string;
					issues?: { message: string }[];
				};
				error =
					res.status === 429
						? 'Too many tries. Please wait a while.'
						: (answer.issues?.[0]?.message ??
							answer.message ??
							'That did not work. Please try again.');
			}
		} catch {
			error = 'Could not reach the server. Check your connection and try again.';
		}
		busy = '';
	}
</script>

<svelte:head><title>Orders · {data.businessName}</title></svelte:head>

<h1>Orders</h1>

{#if !selected && notice}<Notice kind="ok"><p>{notice}</p></Notice>{/if}
{#if !selected && error}<Notice kind="error"><p>{error}</p></Notice>{/if}

{#if !data.sellingEnabled}
	<p class="empty">
		Selling is turned off for your account, so there are no orders to show. You can turn it back on
		in <a href={resolve('/(app)/account/selling')}>Account → Selling</a>.
	</p>
{:else if data.orders.length === 0}
	<p class="empty">
		No orders yet. When clients buy photos from a paid album, their orders appear here.
	</p>
{:else}
	<div class="board">
		{#each COLUMNS as col (col.status)}
			{@const list = data.orders.filter((o) => o.status === col.status)}
			<section aria-labelledby="col-{col.status}">
				<h2 id="col-{col.status}">{col.name} · {list.length}</h2>
				{#if list.length}
					<ul>
						{#each list as o (o.id)}
							<li class="card">
								<button type="button" class="open" onclick={() => open(o)}>
									<strong>#{o.number} {o.buyer.name}</strong>
									<span class="muted">{what(o)}</span>
									<span class="muted">
										{formatPrice(o.totalPence)} · {paidOnline(o) ? 'Card' : 'Own way'} · {day(
											o.placedAt
										)}
									</span>
								</button>
								{#if o.status === 'awaiting_payment'}
									<Button
										busy={busy === `${o.id}:mark-paid`}
										onclick={() => act(o, 'mark-paid', paidNotice(o))}
									>
										Mark paid<span class="visually-hidden"> #{o.number}</span>
									</Button>
								{:else if o.status === 'paid' && o.printCopies}
									<Button
										busy={busy === `${o.id}:start`}
										onclick={() => act(o, 'start', startedNotice(o))}
									>
										Start<span class="visually-hidden"> #{o.number}</span>
									</Button>
								{:else if o.status === 'in_progress'}
									<Button
										onclick={() => {
											open(o);
											sending = true;
										}}
									>
										Mark sent<span class="visually-hidden"> #{o.number}</span>
									</Button>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/each}
	</div>

	{#if closed.length}
		<details class="closed">
			<summary>Refunded and cancelled · {closed.length}</summary>
			<ul>
				{#each closed as o (o.id)}
					<li>
						<button type="button" class="open" onclick={() => open(o)}>
							<strong>#{o.number} {o.buyer.name}</strong>
							<span class="muted">
								{ORDER_STATUS[o.status]} · {formatPrice(o.totalPence)} · {what(o)}
							</span>
						</button>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
{/if}

{#if selected}
	{@const o = selected}
	<Dialog
		title="Order #{o.number}"
		bind:open={() => selected !== null, (open) => !open && closeDetail()}
		wide
	>
		{#snippet children(close)}
			<div class="detail">
				<p class="status"><span class="badge">{ORDER_STATUS[o.status]}</span></p>
				{#if notice}<Notice kind="ok"><p>{notice}</p></Notice>{/if}
				{#if error}<Notice kind="error"><p>{error}</p></Notice>{/if}
				<dl>
					<div>
						<dt>Buyer</dt>
						<dd>
							{o.buyer.name}<br />
							<a href="mailto:{o.buyer.email}">{o.buyer.email}</a>
						</dd>
					</div>
					<div>
						<dt>Album</dt>
						<dd>
							<a href={resolve('/(app)/albums/[id]', { id: o.albumId })}>{o.album}</a>
						</dd>
					</div>
					<div>
						<dt>Payment</dt>
						<dd>
							{paidOnline(o) ? 'Card, through your Stripe account' : 'Your own way'}
							{#if o.stripePaymentIntentId}<br /><span class="muted id">
									{o.stripePaymentIntentId}
								</span>{/if}
						</dd>
					</div>
					{#if o.prints.length}
						<div>
							<dt>Post to</dt>
							<dd>
								{#if o.shipping}
									<address>
										{#each addressLines(o.shipping) as line, i (i)}{line}<br />{/each}
									</address>
								{:else}
									<span class="muted">Not given yet</span>
								{/if}
							</dd>
						</div>
					{/if}
					<div>
						<dt>Dates</dt>
						<dd>
							Placed {day(o.placedAt)}{#if o.paidAt}, paid {day(o.paidAt)}{/if}{#if o.refundedAt},
								refunded {day(o.refundedAt)}{/if}
						</dd>
					</div>
				</dl>
				<ul class="items">
					{#each o.items as item, i (i)}
						<li>
							<span>{item.kind === 'album' ? 'The whole album' : item.filename}</span>
							<span>{formatPrice(item.pricePence)}</span>
						</li>
					{/each}
					{#each o.prints as p (p.id)}
						<li>
							<span>{p.quantity} × {p.productName}, {sizeText(p.size)}: {p.filename}</span>
							<span>{formatPrice(p.pricePence)}</span>
						</li>
					{/each}
					{#if o.prints.length}
						<li>
							<span>UK postage</span>
							<span>{o.postagePence ? formatPrice(o.postagePence) : 'Free'}</span>
						</li>
					{/if}
					<li class="total"><span>Total</span><span>{formatPrice(o.totalPence)}</span></li>
					{#if o.refundedPence > 0 && o.status !== 'refunded'}
						<li>
							<span>Refunded in Stripe</span><span>{formatPrice(o.refundedPence)}</span>
						</li>
					{/if}
				</ul>

				{#if o.prints.length}
					<section class="prints" aria-labelledby="prints-heading">
						<h3 id="prints-heading">Prints · {o.printCopies}</h3>
						<ul>
							{#each o.prints as p (p.id)}
								{@const photo = data.printPhotos[p.photoId]}
								<li>
									{#if photo}
										<CropThumb
											src={photo.thumbUrl}
											width={photo.width}
											height={photo.height}
											crop={p.crop}
										/>
									{/if}
									<span>
										{p.quantity} × {p.productName}, {sizeText(p.size)}
										<span class="muted file">
											{p.filename}{photo ? '' : ' · photo deleted'}
										</span>
									</span>
								</li>
							{/each}
						</ul>
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an API download -->
						<a class="download" href="/api/v1/me/orders/{o.id}/print-files" download>
							Download print files
						</a>
						<p class="muted">
							Full-size crops as {o.buyer.name} chose them, with a sheet of the order. Large orders take
							a minute or two.
						</p>
						{#if o.status === 'sent'}
							<p class="tracking">
								{#if o.tracking}
									Tracking:
									{#if trackingHref(o.tracking)}
										<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the carrier's https link -->
										<a href={trackingHref(o.tracking)} target="_blank" rel="noopener noreferrer">
											{o.tracking}
										</a>
									{:else}{o.tracking}{/if}
								{:else}
									<span class="muted">No tracking given.</span>
								{/if}
								{#if !editingTracking}
									<Button
										variant="quiet"
										onclick={() => {
											tracking = o.tracking ?? '';
											editingTracking = true;
										}}
									>
										Change tracking
									</Button>
								{/if}
							</p>
						{/if}
						{#if sending || editingTracking}
							<form
								class="send"
								onsubmit={(e) => {
									e.preventDefault();
									if (editingTracking)
										void act(o, 'tracking', 'Tracking saved.', {
											tracking: tracking.trim() || null
										});
									else
										void act(
											o,
											'send',
											`Order #${o.number} is sent. ${o.buyer.name} has been told.`,
											{ tracking: tracking.trim() || null }
										);
								}}
							>
								<label>
									<span>Tracking number or link (optional)</span>
									<input maxlength="200" autocomplete="off" bind:value={tracking} />
								</label>
								<div class="actions">
									<Button
										type="submit"
										variant="primary"
										busy={busy === `${o.id}:send` || busy === `${o.id}:tracking`}
									>
										{editingTracking ? 'Save tracking' : 'Mark sent'}
									</Button>
									<Button
										variant="quiet"
										onclick={() => {
											sending = false;
											editingTracking = false;
										}}
									>
										Not now
									</Button>
								</div>
								{#if !editingTracking}
									<p class="muted">{o.buyer.name} is emailed that their prints are on their way.</p>
								{/if}
							</form>
						{/if}
					</section>
				{/if}

				{#if confirmRefund}
					<div class="confirm" role="group" aria-labelledby="refund-q">
						<p id="refund-q">
							{#if paidOnline(o)}
								Refund {formatPrice(o.totalPence)} to {o.buyer.name}'s card through your Stripe
								account? This cannot be undone.
							{:else}
								Have you returned {formatPrice(o.totalPence)} to {o.buyer.name}? This marks the
								order refunded.
							{/if}
							Their downloads stop working and they are emailed.
						</p>
						<div class="actions">
							<Button
								variant="danger"
								busy={busy === `${o.id}:refund`}
								onclick={() => act(o, 'refund', `Order #${o.number} is refunded.`)}
							>
								{paidOnline(o) ? `Refund ${formatPrice(o.totalPence)}` : 'Mark refunded'}
							</Button>
							<Button variant="quiet" onclick={() => (confirmRefund = false)}>Keep it</Button>
						</div>
					</div>
				{:else}
					<div class="actions">
						{#if o.status === 'awaiting_payment'}
							<Button
								variant="primary"
								busy={busy === `${o.id}:mark-paid`}
								onclick={() => act(o, 'mark-paid', paidNotice(o))}
							>
								Mark paid
							</Button>
							<Button
								busy={busy === `${o.id}:cancel`}
								onclick={() => act(o, 'cancel', `Order #${o.number} is cancelled.`)}
							>
								Cancel order
							</Button>
						{/if}
						{#if o.status === 'paid' && o.printCopies}
							<Button
								variant="primary"
								busy={busy === `${o.id}:start`}
								onclick={() => act(o, 'start', startedNotice(o))}
							>
								Start
							</Button>
						{/if}
						{#if (o.status === 'paid' || o.status === 'in_progress') && o.printCopies && !sending}
							<Button
								variant={o.status === 'in_progress' ? 'primary' : undefined}
								onclick={() => (sending = true)}
							>
								Mark sent
							</Button>
						{/if}
						{#if o.status === 'paid' || o.status === 'in_progress' || o.status === 'sent'}
							<Button variant="danger" onclick={() => (confirmRefund = true)}>
								{paidOnline(o) ? 'Refund' : 'Mark refunded'}
							</Button>
						{/if}
						{#if o.status !== 'cancelled'}
							<Button
								busy={busy === `${o.id}:link`}
								onclick={() =>
									act(
										o,
										'link',
										`A new link is on its way to ${o.buyer.email}. The old one no longer works.`
									)}
							>
								Send a new link
							</Button>
						{/if}
						<Button variant="quiet" onclick={close}>Close</Button>
					</div>
				{/if}
			</div>
		{/snippet}
	</Dialog>
{/if}

<style>
	h1 {
		margin: 0 0 24px;
		font-size: 28px;
	}
	.empty,
	.muted {
		color: var(--muted);
	}
	.board {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
		gap: 16px;
		align-items: start;
	}
	section {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 12px;
		border-radius: 12px;
		background: var(--soft);
	}
	h2 {
		margin: 0;
		font-size: 14px;
		font-weight: 600;
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--bg);
	}
	.open {
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 100%;
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.open strong {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.open:focus-visible {
		outline: 3px solid var(--focus, #2f5bd3);
		outline-offset: 4px;
		border-radius: 4px;
	}
	.closed {
		margin-top: 24px;
	}
	.closed summary {
		padding: 10px 0;
		font-weight: 600;
		cursor: pointer;
	}
	.closed ul {
		margin-top: 8px;
	}
	.closed li {
		padding: 8px 12px;
		border: 1px solid var(--line);
		border-radius: 8px;
	}
	.badge {
		display: inline-block;
		padding: 4px 12px;
		border-radius: 999px;
		background: var(--soft);
		font-weight: 600;
	}
	.detail dl {
		display: grid;
		gap: 12px;
		margin: 16px 0;
	}
	.detail dt {
		color: var(--muted);
		font-size: 14px;
	}
	.detail dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.detail a {
		display: inline-flex;
		align-items: center;
		min-height: 24px;
		color: inherit;
	}
	.id {
		font-size: 13px;
	}
	.items {
		gap: 0;
		margin-bottom: 16px;
	}
	.items li {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 0;
		border-bottom: 1px solid var(--line);
	}
	address {
		font-style: normal;
	}
	.prints h3 {
		margin: 16px 0 8px;
		font-size: 16px;
	}
	.prints ul {
		margin: 0 0 12px;
		padding: 0;
		list-style: none;
	}
	.prints li {
		display: flex;
		gap: 12px;
		align-items: center;
		padding: 6px 0;
	}
	.prints .file {
		display: block;
		font-size: 14px;
		overflow-wrap: anywhere;
	}
	.download {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: inherit;
		font-weight: 600;
	}
	.tracking {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		align-items: center;
		overflow-wrap: anywhere;
	}
	.send {
		display: grid;
		gap: 12px;
		margin-top: 8px;
	}
	.send label {
		display: grid;
		gap: 4px;
		font-weight: 600;
	}
	.send input {
		box-sizing: border-box;
		width: 100%;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid currentColor;
		border-radius: 8px;
		background: transparent;
		color: inherit;
		font: inherit;
		font-weight: 400;
	}
	.items li span:first-child {
		overflow-wrap: anywhere;
	}
	.items .total {
		font-weight: 600;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.confirm p {
		margin: 0 0 12px;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
