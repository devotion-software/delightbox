<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { formatDate } from '#lib/format.ts';
	import FileTile from '#lib/components/FileTile.svelte';
	import { REPORT_CATEGORIES } from '#lib/reports.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const r = $derived(data.report);
	const open = $derived(r.status === 'open');
</script>

<svelte:head><title>Report · Admin</title></svelte:head>

<p class="back"><a href={resolve('/admin/reports')}>← Reports</a></p>
<h1>{REPORT_CATEGORIES[r.category]}</h1>
<p class="muted">
	Reported {formatDate(r.createdAt)} ·
	{#if data.albumTitle}“{data.albumTitle}”{:else}album deleted{/if} by
	<a href={resolve('/admin/accounts/[id]', { id: r.photographerId })}>
		{data.businessName ?? 'deleted account'}
	</a>
	{#if !open}· resolved {formatDate(r.resolvedAt!)} by {r.resolvedBy}{/if}
</p>

<blockquote>{r.details}</blockquote>
<p class="muted">
	{r.reporterEmail ? `Reply to: ${r.reporterEmail}` : 'No email given.'} The photographer is never told
	who reported.
</p>

{#if data.albumTakenDownAt}
	<Notice kind="info"><p>This album was taken down {formatDate(data.albumTakenDownAt)}.</p></Notice>
{/if}

{#if open && data.albumExists}
	<section aria-labelledby="photos-heading">
		<h2 id="photos-heading">Photos</h2>
		{#if data.photos}
			<p class="muted">Your look at these photos is recorded.</p>
			<ul class="photos">
				{#each data.photos as p (p.id)}
					<li>
						{#if p.thumbUrl}<img src={p.thumbUrl} alt={p.filename} loading="lazy" />
						{:else}<FileTile filename={p.filename} />{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">
				Photos are shown only for an open report, and each look is recorded on the account.
			</p>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- this page with ?photos=1 -->
			<a class="button-link" href="?photos=1">Show the album's photos</a>
		{/if}
	</section>
{/if}

{#if open}
	<section aria-labelledby="act-heading">
		<h2 id="act-heading">Decide</h2>
		{#if form && 'error' in form}<Notice kind="error"><p>{form.error}</p></Notice>{/if}
		{#if data.albumExists && !data.albumTakenDownAt}
			<form method="POST" action="?/takeDown" use:enhance class="row">
				<label>
					<span>Reason for taking it down (shown to the photographer)</span>
					<input name="reason" required minlength="3" maxlength="1000" autocomplete="off" />
				</label>
				<Button type="submit" variant="danger">Take down album</Button>
			</form>
		{/if}
		<form method="POST" action="?/resolve" use:enhance class="row">
			<label>
				<span>Note on what was decided (kept in the record)</span>
				<input name="reason" required minlength="3" maxlength="1000" autocomplete="off" />
			</label>
			<Button type="submit">Mark resolved</Button>
		</form>
	</section>
{/if}

<style>
	.back a,
	.button-link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.muted {
		color: var(--muted);
	}
	blockquote {
		margin: 16px 0;
		padding: 16px;
		border-left: 4px solid var(--line);
		background: var(--soft);
		white-space: pre-wrap;
	}
	section {
		margin-top: 32px;
		display: grid;
		gap: 12px;
	}
	h2 {
		margin: 0;
	}
	.photos {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: 8px;
	}
	.photos img {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: 6px;
		background: var(--soft);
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
</style>
