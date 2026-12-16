<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import AlbumCover from '#lib/components/admin/AlbumCover.svelte';
	import Button from '#lib/components/admin/Button.svelte';
	import Dialog from '#lib/components/admin/Dialog.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { formatPence } from '#lib/billing.ts';
	import { albumMeta, daysLeft, formatBytes, formatDate, isExpired } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let createOpen = $state(false);
	let creating = $state(false);
	const createErrors = $derived(form?.form === 'create' ? form.fields : {});

	// A failed create re-renders the page: open the dialog again so the errors are seen.
	$effect(() => {
		if (form?.form === 'create') createOpen = true;
	});

	const startingPoints = [
		{ value: 'editorial', name: 'Editorial', about: 'Large cover, centred title, flowing columns' },
		{ value: 'studio', name: 'Studio', about: 'White, side menu, even grid with file names' },
		{ value: 'cinematic', name: 'Cinematic', about: 'Dark, title on the cover, flowing rows' }
	];
</script>

<svelte:head><title>Albums · {data.businessName}</title></svelte:head>

<h1 class="visually-hidden">Albums</h1>

<div class="summary">
	<dl>
		<div>
			<dt>This month (estimate)</dt>
			<dd>
				<a class="stat" href={resolve('/(app)/account/billing')}>
					{formatPence(data.estimatePence)}
				</a>
			</dd>
		</div>
		<div>
			<dt>Stored</dt>
			<dd>{formatBytes(data.storedBytes)}</dd>
		</div>
		<div>
			<dt>Orders waiting</dt>
			<dd><a class="stat" href={resolve('/(app)/orders')}>{data.ordersWaiting}</a></dd>
		</div>
	</dl>
	<Button variant="primary" onclick={() => (createOpen = true)}>Upload new album</Button>
</div>

{#if form?.restored}<Notice kind="ok"><p>Album restored.</p></Notice>{/if}

{#if data.albums.length}
	<ul class="albums" aria-label="Albums">
		{#each data.albums as album (album.id)}
			<li>
				<article class:expired={isExpired(album.expiresAt)}>
					<AlbumCover albumId={album.id} src={album.coverUrl} />
					<div class="card-text">
						<div>
							<h2>{album.title}</h2>
							<p class="muted">{albumMeta(album)}</p>
						</div>
						<a class="pill" href={resolve('/(app)/albums/[id]', { id: album.id })}>
							{album.status === 'draft' ? 'Finish' : 'Manage'}<span class="visually-hidden">
								{album.title}
							</span>
						</a>
					</div>
				</article>
			</li>
		{/each}
	</ul>
{:else}
	<div class="empty">
		<h2>No albums yet</h2>
		<p class="muted">Create your first album, then add photos to it.</p>
		<Button variant="primary" onclick={() => (createOpen = true)}>Upload new album</Button>
	</div>
{/if}

{#if data.deleted.length}
	<section class="deleted" aria-labelledby="deleted-heading">
		<h2 id="deleted-heading">Recently deleted</h2>
		<p class="muted">
			Deleted albums can be restored for 30 days. Until then their photos still count towards
			storage.
		</p>
		<ul>
			{#each data.deleted as album (album.id)}
				<li>
					<div>
						<strong>{album.title}</strong>
						<span class="muted">
							Deleted {formatDate(album.deletedAt)} · {daysLeft(album.restoreUntil)} days left
						</span>
					</div>
					<form method="POST" action="?/restore" use:enhance>
						<input type="hidden" name="id" value={album.id} />
						<Button type="submit">
							Restore<span class="visually-hidden"> {album.title}</span>
						</Button>
					</form>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<Dialog bind:open={createOpen} title="New album">
	{#snippet children(close)}
		<form
			method="POST"
			action="?/create"
			class="stack"
			use:enhance={() => {
				creating = true;
				return async ({ update }) => {
					await update();
					creating = false;
				};
			}}
		>
			<Field
				label="Title"
				name="title"
				maxlength={200}
				required
				autocomplete="off"
				error={createErrors.title}
			/>
			<Field
				label="Shoot date"
				hint="Optional"
				name="shootDate"
				type="date"
				error={createErrors.shootDate}
			/>
			<fieldset>
				<legend>Starting point</legend>
				<p class="muted hint">You can change every setting later.</p>
				{#each startingPoints as point, i (point.value)}
					<label class="choice">
						<input type="radio" name="startingPoint" value={point.value} checked={i === 0} />
						<span><strong>{point.name}</strong><span class="muted">{point.about}</span></span>
					</label>
				{/each}
				{#each data.presets as preset (preset.id)}
					<label class="choice">
						<input type="radio" name="startingPoint" value="preset:{preset.id}" />
						<span><strong>{preset.name}</strong><span class="muted">Your preset</span></span>
					</label>
				{/each}
			</fieldset>
			<div class="dialog-actions">
				<Button onclick={close}>Cancel</Button>
				<Button type="submit" variant="primary" busy={creating}>Create album</Button>
			</div>
		</form>
	{/snippet}
</Dialog>

<style>
	.summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 32px;
		margin-bottom: 32px;
	}
	dl {
		display: flex;
		gap: 48px;
		margin: 0;
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
		font-size: 32px;
		font-weight: 600;
	}
	.summary :global(.button) {
		min-height: 48px;
		padding: 0 24px;
	}
	.albums {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr));
		gap: 24px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	article {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.card-text {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.card-text h2 {
		margin: 0;
		font-size: 17px;
		overflow-wrap: anywhere;
	}
	.card-text p {
		margin: 0;
	}
	.pill {
		flex: none;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 999px;
		text-decoration: none;
	}
	.pill:hover {
		background: var(--soft);
	}
	.empty {
		padding: 48px 24px;
		border: 1px dashed var(--line);
		border-radius: 12px;
		text-align: center;
	}
	.deleted {
		margin-top: 56px;
		max-width: 680px;
	}
	.deleted ul {
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.deleted li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 12px 16px;
	}
	.deleted li + li {
		border-top: 1px solid var(--line);
	}
	.deleted strong {
		display: block;
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
		display: grid;
		gap: 8px;
	}
	legend {
		font-weight: 600;
		padding: 0;
	}
	.hint {
		margin: 0;
		font-size: 14px;
	}
	.choice {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		cursor: pointer;
	}
	.choice:has(input:checked) {
		border-color: var(--fg);
	}
	.choice input {
		margin-top: 3px;
		accent-color: var(--fg);
	}
	.choice > span {
		display: grid;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
	/* Expired (step 20): its gallery no longer opens. */
	.expired :global(img) {
		filter: grayscale(1);
		opacity: 0.6;
	}
	.stat {
		display: inline-flex;
		align-items: center;
		min-width: 44px;
		min-height: 44px;
		color: inherit;
		text-decoration: none;
	}
	.stat:hover {
		text-decoration: underline;
	}
</style>
