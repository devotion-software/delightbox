<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { FREE_BYTES, formatPence } from '#lib/billing.ts';
	import { formatBytes } from '#lib/format.ts';
	import { ApiError, request } from '#lib/editor/request.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import type { PageProps } from './$types';

	// Billing (steps 21-22): what is stored, this month's estimated bill, the card Stripe charges
	// on the 2nd, and past months with their invoices. Cards are added on Stripe's own page.

	let { data }: PageProps = $props();
	const b = $derived(data.billing);

	let busy = $state(false);
	let problem = $state('');

	async function addCard() {
		busy = true;
		problem = '';
		try {
			const { url } = await request<{ url: string }>('POST', '/me/billing/card');
			window.location.assign(url);
		} catch (e) {
			problem =
				e instanceof ApiError && e.status === 429
					? 'Too many tries. Please wait a while and try again.'
					: 'Stripe could not be reached. Please try again.';
			busy = false;
		}
	}

	async function removeCard() {
		if (!confirm('Remove this card? Future bills will be emailed to you with a link to pay.'))
			return;
		busy = true;
		problem = '';
		try {
			await request('DELETE', '/me/billing/card');
			await invalidateAll();
		} catch {
			problem = 'The card could not be removed. Please try again.';
		} finally {
			busy = false;
		}
	}

	// Monthly limit (step 23), entered in pounds and stored in pence.
	// Follows the saved limit; typing overrides it until the next save.
	let capText = $derived(b.capPence === null ? '' : (b.capPence / 100).toFixed(2));
	let capError = $state<string | null>(null);
	let capSaved = $state(false);

	async function saveCap(pence: number | null) {
		capError = null;
		capSaved = false;
		busy = true;
		try {
			await request('PATCH', '/me/billing', { capPence: pence });
			await invalidateAll();
			capSaved = true;
		} catch (e) {
			capError =
				e instanceof ApiError && e.issues.length
					? e.issues[0].message
					: 'The limit could not be saved. Please try again.';
		} finally {
			busy = false;
		}
	}

	function submitCap(event: SubmitEvent) {
		event.preventDefault();
		const text = capText.trim().replace(/^£/, '');
		if (text === '') return void saveCap(null);
		if (!/^\d+(\.\d{1,2})?$/.test(text)) {
			capError = 'Enter an amount in pounds, such as 5 or 7.50';
			return;
		}
		void saveCap(Math.round(Number(text) * 100));
	}

	const STATUS: Record<string, string> = {
		free: 'Free',
		pending: 'Being sent',
		open: 'Due',
		paid: 'Paid',
		failed: 'Payment failed',
		action_required: 'Needs confirming',
		void: 'Cancelled',
		uncollectible: 'Unpaid'
	};
	const brandName = (brand: string) =>
		({ visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express' })[brand] ??
		brand.charAt(0).toUpperCase() + brand.slice(1);

	const monthName = (month: string) => {
		const [y, m] = month.split('-').map(Number);
		return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
	};
	const thisMonth = $derived(monthName(b.current.month).split(' ')[0]);
</script>

<svelte:head><title>Billing · {data.businessName}</title></svelte:head>

<div class="page">
	<h1>Billing</h1>
	<p class="muted">
		Your first 1 GB is free. Above that, storage costs {b.prices.pencePerGb}p per GB a month, at
		least {formatPence(b.prices.minimumPence)}. It is worked out from the average size of your
		original photos over the month, so photos stored for part of a month count for that part.
		Backups are included. VAT is not charged.
	</p>

	{#if data.cardSaved}<Notice kind="ok"><p>Card saved.</p></Notice>{/if}
	{#each b.unpaid as u (u.month)}
		<Notice kind="error">
			<p>
				{u.status === 'action_required'
					? `Your bank needs you to confirm the payment for ${monthName(u.month)} (${formatPence(u.amountPence)}).`
					: `Your payment for ${monthName(u.month)} (${formatPence(u.amountPence)}) didn't go through.`}
				{#if u.hostedUrl}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- Stripe's own invoice page -->
					<a href={u.hostedUrl}>Pay now</a>
				{/if}
				{#if u.status === 'failed'}or update your card below.{/if}
			</p>
		</Notice>
	{/each}

	{#if b.uploadBlock}
		<Notice kind="error">
			<p data-testid="uploads-paused">
				<strong>New uploads are paused.</strong>
				{b.uploadBlock.message}
			</p>
		</Notice>
	{/if}

	<section aria-labelledby="month-heading">
		<h2 id="month-heading">{monthName(b.current.month)}</h2>
		<dl class="summary">
			<div>
				<dt>{thisMonth}'s bill (estimate)</dt>
				<dd>{formatPence(b.current.estimatePence)}</dd>
			</div>
			<div>
				<dt>Stored now</dt>
				<dd>{formatBytes(b.current.storedBytes)}</dd>
			</div>
			<div>
				<dt>Average so far</dt>
				<dd>{formatBytes(b.current.averageBytes)}</dd>
			</div>
		</dl>
		<p class="muted">
			The estimate assumes what you store now stays until the end of {thisMonth}. Day {b.current
				.daysSoFar} of {b.current.days}.
		</p>
	</section>

	<section aria-labelledby="card-heading">
		<h2 id="card-heading">Card</h2>
		{#if !data.paymentsOn}
			<p class="muted">Card payments aren't switched on yet. Nothing is charged until they are.</p>
		{:else if b.card}
			<p class="card">
				{brandName(b.card.brand)} ending {b.card.last4}, expires
				{String(b.card.expMonth).padStart(2, '0')}/{String(b.card.expYear).slice(-2)}
			</p>
			<p class="muted">Each month's bill is charged to this card on the 2nd.</p>
			<div class="actions">
				<Button onclick={addCard} disabled={busy}>Replace card</Button>
				<Button variant="quiet" onclick={removeCard} disabled={busy}>Remove card</Button>
			</div>
		{:else}
			<p class="muted">
				{b.current.storedBytes > FREE_BYTES
					? 'You store more than the free 1 GB. Add a card so each bill is paid automatically on the 2nd of the month.'
					: 'No card needed while you stay within the free 1 GB. Add one so bills are paid automatically once you go over it.'}
				Card details are taken by Stripe, never stored by us.
			</p>
			<div class="actions">
				<Button variant="primary" onclick={addCard} disabled={busy}>Add a card</Button>
			</div>
		{/if}
		{#if problem}<Notice kind="error"><p>{problem}</p></Notice>{/if}
	</section>

	<section aria-labelledby="limit-heading">
		<h2 id="limit-heading">Monthly limit</h2>
		<p class="muted">
			New uploads stop once storing more would take your monthly bill over this amount. Your
			galleries stay online whatever happens. Leave it empty for no limit.
		</p>
		<form class="limit" onsubmit={submitCap} novalidate>
			<Field
				label="Monthly limit (£)"
				inputmode="decimal"
				autocomplete="off"
				bind:value={capText}
				error={capError}
				oninput={() => (capSaved = false)}
			/>
			<div class="actions">
				<Button type="submit" variant="primary" disabled={busy}>Save limit</Button>
				{#if b.capPence !== null}
					<Button variant="quiet" disabled={busy} onclick={() => void saveCap(null)}>
						Remove limit
					</Button>
				{/if}
			</div>
		</form>
		{#if capSaved}
			<Notice kind="ok">
				<p>
					{b.capPence === null
						? 'Limit removed.'
						: `Limit set to ${formatPence(b.capPence)} a month.`}
				</p>
			</Notice>
		{/if}
	</section>

	<section aria-labelledby="history-heading">
		<h2 id="history-heading">Past months</h2>
		{#if b.months.length}
			<table>
				<thead>
					<tr>
						<th scope="col">Month</th><th scope="col">Average stored</th><th scope="col">
							Status
						</th><th scope="col">Bill</th>
					</tr>
				</thead>
				<tbody>
					{#each b.months as m (m.month)}
						<tr>
							<th scope="row">{monthName(m.month)}</th>
							<td>{formatBytes(m.averageBytes)}</td>
							<td>
								{m.status ? STATUS[m.status] : ''}
								{#if m.hostedUrl}
									<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- Stripe's own invoice page -->
									<a href={m.hostedUrl} aria-label="Invoice for {monthName(m.month)}">Invoice</a>
								{/if}
							</td>
							<td>{formatPence(m.pence)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{:else}
			<p class="muted">Your first month is still going.</p>
		{/if}
	</section>
</div>

<style>
	.page {
		max-width: 760px;
	}
	h1,
	h2 {
		margin: 0;
	}
	section {
		margin-top: 40px;
		display: grid;
		gap: 16px;
	}
	.muted {
		margin: 8px 0 0;
		color: var(--muted);
	}
	section .muted {
		margin: 0;
	}
	.summary {
		display: flex;
		flex-wrap: wrap;
		gap: 16px 48px;
		margin: 0;
	}
	.summary dt {
		color: var(--muted);
	}
	.summary dd {
		margin: 0;
		font-size: 32px;
		font-weight: 600;
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		padding: 12px 8px;
		border-bottom: 1px solid var(--line);
		text-align: left;
		font-weight: 400;
	}
	thead th {
		color: var(--muted);
	}
	td:last-child,
	thead th:last-child {
		text-align: right;
	}
	.card {
		margin: 0;
		font-size: 18px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}
	td a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		margin-left: 8px;
	}
	.limit {
		display: grid;
		gap: 12px;
		max-width: 320px;
	}
</style>
