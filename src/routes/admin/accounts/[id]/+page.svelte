<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { formatPence } from '#lib/billing.ts';
	import { formatBytes, formatDate } from '#lib/format.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const a = $derived(data.account);

	const STATUS: Record<string, string> = {
		free: 'Free',
		pending: 'Not sent yet',
		open: 'Due',
		paid: 'Paid',
		failed: 'Payment failed',
		action_required: 'Needs confirming',
		void: 'Cancelled',
		uncollectible: 'Unpaid'
	};
	const ACTIONS: Record<string, string> = {
		suspend: 'Suspended the account',
		unsuspend: 'Lifted the suspension',
		take_down: 'Took down an album',
		restore_album: 'Restored an album',
		resolve_report: 'Resolved a report',
		view_reported_photos: "Viewed a reported album's photos",
		delete_account: 'Deleted the account'
	};
	const albumTitle = (id: string | null) => a.albums.find((x) => x.id === id)?.title ?? '';
	const describe = (act: (typeof a.actions)[number]) =>
		[
			formatDate(act.createdAt),
			act.adminEmail,
			[
				ACTIONS[act.action] ?? act.action,
				act.albumId ? ` “${albumTitle(act.albumId)}”` : '',
				act.reason ? `: ${act.reason}` : ''
			].join('')
		].join(' · ');
	const galleryUrl = (x: { slug: string; urlKey: string }) => `/${a.slug}/${x.slug}-${x.urlKey}`;
</script>

<svelte:head><title>{a.businessName} · Admin</title></svelte:head>

<p class="back"><a href={resolve('/admin')}>← Accounts</a></p>
<h1>{a.businessName}</h1>
<p class="muted">
	{a.email ?? 'No sign-in'} · joined {formatDate(a.createdAt)} · this month about {formatPence(
		data.estimatePence
	)}
	{#if data.capPence !== null}· limit {formatPence(data.capPence)}{/if}
	· {data.card ? `card ${data.card.brand} …${data.card.last4}` : 'no card'}
</p>

<section aria-labelledby="status-heading">
	<h2 id="status-heading">Account</h2>
	{#if a.suspendedAt}
		<Notice kind="error">
			<p>
				<strong>Suspended {formatDate(a.suspendedAt)}.</strong> Reason: {a.suspendReason}
			</p>
		</Notice>
	{/if}
	{#if form?.form === 'suspend' && 'error' in form}
		<Notice kind="error"><p>{form.error}</p></Notice>
	{/if}
	<form method="POST" action={a.suspendedAt ? '?/unsuspend' : '?/suspend'} use:enhance class="row">
		<label>
			<span>
				Reason (kept in the record{a.suspendedAt ? '' : ' and shown to the photographer'})
			</span>
			<input name="reason" required minlength="3" maxlength="1000" autocomplete="off" />
		</label>
		<Button type="submit" variant={a.suspendedAt ? 'secondary' : 'danger'}>
			{a.suspendedAt ? 'Lift suspension' : 'Suspend account'}
		</Button>
	</form>
	<p class="muted">
		Suspending takes every gallery offline and pauses new uploads. The photographer can still sign
		in and sees the reason.
	</p>
</section>

<section aria-labelledby="delete-heading">
	<h2 id="delete-heading">Delete account</h2>
	<p class="muted">
		Deletes every album, photo and gallery for good, and the sign-in. Bills up to today are sent
		first (an unpaid one does not stop this). The photographer is emailed. The record keeps the
		account ID only.
	</p>
	{#if form?.form === 'delete' && 'error' in form}
		<Notice kind="error"><p>{form.error}</p></Notice>
	{/if}
	<form method="POST" action="?/deleteAccount" use:enhance class="row">
		<label>
			<span>Reason (kept in the record)</span>
			<input name="reason" required minlength="3" maxlength="1000" autocomplete="off" />
		</label>
		<label>
			<span>Type “{a.businessName}” to confirm</span>
			<input name="confirm" required autocomplete="off" />
		</label>
		<Button type="submit" variant="danger">Delete account</Button>
	</form>
</section>

<section aria-labelledby="albums-heading">
	<h2 id="albums-heading">Albums</h2>
	{#if a.albums.length}
		<ul class="albums">
			{#each a.albums as x (x.id)}
				<li>
					<div>
						<strong>{x.title}</strong>
						<span class="muted">
							{x.photoCount} photos · {formatBytes(x.bytes)} · {x.status}
							{x.deletedAt ? '· in Recently deleted' : ''}
							{x.expiresAt && new Date(x.expiresAt) <= new Date() ? '· expired' : ''}
						</span>
						{#if x.status === 'published'}
							<span class="muted">Address: {galleryUrl(x)}</span>
						{/if}
						{#if x.takenDownAt}
							<span class="removed">
								Taken down {formatDate(x.takenDownAt)}: {x.takedownReason}
							</span>
						{/if}
					</div>
					{#if form?.form === `album-${x.id}` && 'error' in form}
						<Notice kind="error"><p>{form.error}</p></Notice>
					{/if}
					<form
						method="POST"
						action={x.takenDownAt ? '?/restoreAlbum' : '?/takeDown'}
						use:enhance
						class="row"
					>
						<input type="hidden" name="albumId" value={x.id} />
						<label>
							<span>Reason</span>
							<input name="reason" required minlength="3" maxlength="1000" autocomplete="off" />
						</label>
						<Button type="submit" variant={x.takenDownAt ? 'secondary' : 'danger'}>
							{x.takenDownAt ? 'Restore' : 'Take down'}
						</Button>
					</form>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">No albums.</p>
	{/if}
</section>

<section aria-labelledby="bills-heading">
	<h2 id="bills-heading">Bills</h2>
	{#if data.invoices.length}
		<!-- A named region that scrolls sideways takes focus so keyboards can scroll it. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap" role="region" aria-label="Bills" tabindex="0">
			<table>
				<thead>
					<tr>
						<th scope="col">Month</th>
						<th scope="col">Amount</th>
						<th scope="col">Status</th>
						<th scope="col">Stripe</th>
					</tr>
				</thead>
				<tbody>
					{#each data.invoices as i (i.id)}
						<tr>
							<th scope="row">{i.month}</th>
							<td>{formatPence(i.amountPence)}</td>
							<td>
								{STATUS[i.status]}{i.collection === 'email' ? ' (emailed)' : ''}
								{#if i.lastError}<br /><span class="removed">
										Send failed {i.sendAttempts}×: {i.lastError}
									</span>{/if}
							</td>
							<td>{i.stripeInvoiceId ?? '—'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<p class="muted">No bills yet.</p>
	{/if}
</section>

<section aria-labelledby="log-heading">
	<h2 id="log-heading">Admin record</h2>
	{#if a.actions.length}
		<ul class="log">
			{#each a.actions as act (act.id)}
				<li>{describe(act)}</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">Nothing yet.</p>
	{/if}
</section>

<style>
	.back a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.muted {
		color: var(--muted);
	}
	section {
		margin-top: 40px;
		display: grid;
		gap: 12px;
	}
	h2 {
		margin: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 12px;
	}
	label {
		display: grid;
		gap: 4px;
		flex: 1 1 280px;
	}
	label span {
		color: var(--muted);
		font-size: 14px;
	}
	input {
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.albums {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 16px;
	}
	.albums li {
		display: grid;
		gap: 8px;
		padding: 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.albums li > div {
		display: grid;
		gap: 2px;
	}
	.removed {
		color: var(--danger);
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		padding: 10px 8px;
		border-bottom: 1px solid var(--line);
		text-align: left;
		font-weight: 400;
	}
	.log {
		margin: 0;
		padding-left: 20px;
		display: grid;
		gap: 6px;
	}
	.table-wrap {
		width: 100%;
		overflow-x: auto;
	}
</style>
