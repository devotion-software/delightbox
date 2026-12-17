<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '#lib/components/admin/Button.svelte';
	import Dialog from '#lib/components/admin/Dialog.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { plural } from '#lib/format.ts';
	import { ORDER_STATUS, addressLines } from '#lib/orders.ts';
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

	function open(o: Order) {
		error = '';
		notice = '';
		confirmRefund = false;
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- the resolved page with its query
		void goto(`${resolve('/(app)/orders')}?order=${o.id}`, { reset: false });
	}

	function closeDetail() {
		if (page.url.searchParams.has('order'))
			void goto(resolve('/(app)/orders'), { reset: false, replace: true });
	}

	async function act(o: Order, action: 'mark-paid' | 'cancel' | 'refund' | 'link', done: string) {
		busy = `${o.id}:${action}`;
		error = '';
		notice = '';
		try {
			const res = await fetch(`/api/v1/me/orders/${o.id}/${action}`, { method: 'POST' });
			if (res.ok) {
				notice = done;
				confirmRefund = false;
				await invalidateAll();
			} else {
				const body = (await res.json().catch(() => ({}))) as { message?: string };
				error =
					res.status === 429
						? 'Too many tries. Please wait a while.'
						: (body.message ?? 'That did not work. Please try again.');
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

{#if data.orders.length === 0}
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
										onclick={() =>
											act(
												o,
												'mark-paid',
												`Order #${o.number} is paid. The buyer can download their photos.`
											)}
									>
										Mark paid<span class="visually-hidden"> #{o.number}</span>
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
								onclick={() =>
									act(
										o,
										'mark-paid',
										`Order #${o.number} is paid. The buyer can download their photos.`
									)}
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
