<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatBytes, formatDate } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const filters = $derived([
		{ value: 'all', label: `All (${data.summary.accounts})` },
		{ value: 'failed', label: `Failed payments (${data.summary.failedBills})` },
		{ value: 'overdue', label: `Unpaid emailed bills (${data.summary.overdueBills})` },
		{ value: 'suspended', label: 'Suspended' },
		{ value: 'errors', label: 'Send errors' }
	]);
</script>

<svelte:head><title>Accounts · Admin</title></svelte:head>

<h1>Accounts</h1>
{#if data.deleted}<p role="status" class="deleted">The account was deleted.</p>{/if}

<nav class="filters" aria-label="Show">
	{#each filters as f (f.value)}
		<a
			href={f.value === 'all' ? resolve('/admin') : resolve(`/admin?show=${f.value}`)}
			aria-current={data.show === f.value ? 'page' : undefined}
		>
			{f.label}
		</a>
	{/each}
</nav>

{#if data.accounts.length}
	<!-- A named region that scrolls sideways takes focus so keyboards can scroll it. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="region" aria-label="Accounts" tabindex="0">
		<table>
			<thead>
				<tr>
					<th scope="col">Studio</th>
					<th scope="col">Sign-in</th>
					<th scope="col">Joined</th>
					<th scope="col">Stored</th>
					<th scope="col">Card</th>
					<th scope="col">Status</th>
				</tr>
			</thead>
			<tbody>
				{#each data.accounts as a (a.id)}
					<tr>
						<th scope="row">
							<a href={resolve('/admin/accounts/[id]', { id: a.id })}>{a.businessName}</a>
						</th>
						<td>{a.email ?? '—'}</td>
						<td>{formatDate(a.createdAt)}</td>
						<td>{formatBytes(a.storedBytes)}</td>
						<td>{a.hasCard ? 'Yes' : 'No'}</td>
						<td>
							{[
								a.suspendedAt ? 'Suspended' : '',
								a.failedBills ? 'Payment failed' : '',
								a.overdueBills ? 'Emailed bill unpaid' : '',
								a.sendErrors ? 'Send error' : ''
							]
								.filter(Boolean)
								.join(', ') || 'OK'}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{:else}
	<p class="muted">No accounts here.</p>
{/if}

<style>
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 16px 0 24px;
	}
	.filters a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 999px;
		text-decoration: none;
	}
	.filters a[aria-current='page'] {
		background: var(--fg);
		color: var(--bg);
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
	tbody th a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-weight: 600;
	}
	.muted {
		color: var(--muted);
	}
	.deleted {
		padding: 12px 16px;
		border-radius: 10px;
		background: var(--soft);
	}
	.table-wrap {
		width: 100%;
		overflow-x: auto;
	}
</style>
