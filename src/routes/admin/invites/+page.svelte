<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatDate } from '#lib/format.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Invites · Admin</title></svelte:head>

<h1>Invite codes</h1>
<p class="muted">Sign-up needs an invite code during the beta. Each code is shown once.</p>

{#if form && 'created' in form && form.created}
	<Notice kind="ok">
		<p>
			New code: <strong class="code" data-testid="new-invite">{form.created.code}</strong> · valid
			until
			{formatDate(form.created.expiresAt)}. Copy it now: it is not shown again.
		</p>
	</Notice>
{/if}
{#if form && 'error' in form}<Notice kind="error"><p>{form.error}</p></Notice>{/if}

<form method="POST" action="?/create" use:enhance class="row">
	<label><span>Uses</span><input name="uses" type="number" min="1" max="1000" value="1" /></label>
	<label>
		<span>Days valid</span><input name="days" type="number" min="1" max="365" value="30" />
	</label>
	<label class="wide">
		<span>Note (who it is for)</span><input name="note" maxlength="200" autocomplete="off" />
	</label>
	<Button type="submit" variant="primary">Make a code</Button>
</form>

<!-- A named region that scrolls sideways takes focus so keyboards can scroll it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="table-wrap" role="region" aria-label="Invite codes" tabindex="0">
	<table>
		<thead>
			<tr>
				<th scope="col">Note</th>
				<th scope="col">Uses left</th>
				<th scope="col">Expires</th>
				<th scope="col"><span class="visually-hidden">Actions</span></th>
			</tr>
		</thead>
		<tbody>
			{#each data.invites as i (i.id)}
				<tr>
					<th scope="row">{i.note ?? '—'}</th>
					<td>{i.usesLeft}</td>
					<td>{formatDate(i.expiresAt)}</td>
					<td>
						{#if i.usable}
							<form method="POST" action="?/revoke" use:enhance>
								<input type="hidden" name="id" value={i.id} />
								<Button type="submit" variant="quiet">
									Revoke<span class="visually-hidden"> {i.note ?? ''}</span>
								</Button>
							</form>
						{:else}
							<span class="muted">Not usable</span>
						{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.muted {
		color: var(--muted);
	}
	.code {
		font-family: ui-monospace, monospace;
		font-size: 18px;
		letter-spacing: 0.05em;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 12px;
		margin: 24px 0;
	}
	label {
		display: grid;
		gap: 4px;
		width: 120px;
	}
	label.wide {
		flex: 1 1 240px;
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
	.table-wrap {
		width: 100%;
		overflow-x: auto;
	}
</style>
