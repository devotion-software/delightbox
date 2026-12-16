<script lang="ts">
	import { formatPence } from '#lib/billing.ts';
	import { formatBytes } from '#lib/format.ts';
	import type { PageProps } from './$types';

	// Billing (step 21): what is stored, this month's estimated bill, and past months. Cards and
	// Stripe invoices arrive in step 22.

	let { data }: PageProps = $props();
	const b = $derived(data.billing);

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

	<section aria-labelledby="history-heading">
		<h2 id="history-heading">Past months</h2>
		{#if b.months.length}
			<table>
				<thead>
					<tr>
						<th scope="col">Month</th><th scope="col">Average stored</th><th scope="col">Bill</th>
					</tr>
				</thead>
				<tbody>
					{#each b.months as m (m.month)}
						<tr>
							<th scope="row">{monthName(m.month)}</th>
							<td>{formatBytes(m.averageBytes)}</td>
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
</style>
