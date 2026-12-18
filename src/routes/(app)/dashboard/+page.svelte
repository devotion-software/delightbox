<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import AlbumCover from '#lib/components/admin/AlbumCover.svelte';
	import Button from '#lib/components/admin/Button.svelte';
	import Dialog from '#lib/components/admin/Dialog.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { albumMeta, daysLeft, formatDate, isExpired } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let createOpen = $state(false);
	let creating = $state(false);
	const createErrors = $derived<Record<string, string | undefined>>(
		form?.form === 'create' && 'fields' in form ? (form.fields ?? {}) : {}
	);

	// A failed create re-renders the page: open the dialog again so the errors are seen.
	$effect(() => {
		if (form?.form === 'create') createOpen = true;
	});

	// Album categories (owner, 18 Dec 2026): filter buttons, kept in the address so Back works.
	const selected = $derived(
		data.categories.find((c) => c.id === page.url.searchParams.get('category')) ?? null
	);
	const shown = $derived(
		selected ? data.albums.filter((a) => a.categoryIds.includes(selected.id)) : data.albums
	);
	let categoriesOpen = $state(false);
	const categoryMessage = $derived(
		form && 'message' in form && form.form === 'categories' ? form.message : ''
	);
	$effect(() => {
		if (form?.form === 'categories' && 'message' in form) categoriesOpen = true;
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
	{#if data.categories.length}
		<nav class="filters" aria-label="Categories">
			<a href={resolve('dashboard')} aria-current={selected ? undefined : 'page'}>All</a>
			{#each data.categories as c (c.id)}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the resolved dashboard with its filter -->
				<a
					href="{resolve('dashboard')}?category={c.id}"
					aria-current={selected?.id === c.id ? 'page' : undefined}
				>
					{c.name}<span class="count">{c.albumCount}</span>
				</a>
			{/each}
			<button type="button" class="edit" onclick={() => (categoriesOpen = true)}>
				Edit categories
			</button>
		</nav>
	{:else}
		<span></span>
	{/if}
	<div class="create">
		<a class="pill" href={resolve('/(app)/albums/import')}>Import albums</a>
		<Button variant="primary" onclick={() => (createOpen = true)}>Create new album</Button>
	</div>
</div>

{#if form?.restored}<Notice kind="ok"><p>Album restored.</p></Notice>{/if}

{#if data.albums.length && !shown.length && selected}
	<div class="empty">
		<h2>No albums in {selected.name}</h2>
		<p class="muted">Add albums to it from each album's page, under Categories.</p>
	</div>
{:else if data.albums.length}
	<ul class="albums" aria-label={selected ? `Albums in ${selected.name}` : 'Albums'}>
		{#each shown as album (album.id)}
			<li>
				<article class:expired={isExpired(album.expiresAt)}>
					<AlbumCover albumId={album.id} src={album.coverUrl} />
					<div class="card-text">
						<div>
							<h2>{album.title}</h2>
							<p class="muted">{albumMeta(album)}</p>
						</div>
						<a class="pill card-link" href={resolve('/(app)/albums/[id]', { id: album.id })}>
							Manage<span class="visually-hidden">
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
		<p class="muted">
			Create your first album, then add photos to it. Moving from another platform? Import the
			galleries you downloaded there.
		</p>
		<div class="create">
			<a class="pill" href={resolve('/(app)/albums/import')}>Import albums</a>
			<Button variant="primary" onclick={() => (createOpen = true)}>Create new album</Button>
		</div>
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

<Dialog bind:open={categoriesOpen} title="Categories">
	{#snippet children(close)}
		<div class="category-dialog">
			<p class="muted">
				Your own labels for finding albums. An album can be in several; choose them on its page.
				Clients don't see them.
			</p>
			{#if categoryMessage}<Notice kind="error"><p>{categoryMessage}</p></Notice>{/if}
			<ul class="category-list">
				{#each data.categories as c (c.id)}
					<li>
						<form
							method="POST"
							action="?/renameCategory"
							class="rename"
							use:enhance={() =>
								({ update }) =>
									update({ reset: false })}
						>
							<input type="hidden" name="id" value={c.id} />
							<label class="visually-hidden" for="category-{c.id}">Name of {c.name}</label>
							<input id="category-{c.id}" name="name" value={c.name} maxlength="60" required />
							<Button type="submit">Rename<span class="visually-hidden"> {c.name}</span></Button>
						</form>
						<form method="POST" action="?/deleteCategory" use:enhance>
							<input type="hidden" name="id" value={c.id} />
							<Button type="submit" variant="quiet">
								Delete<span class="visually-hidden"> {c.name}</span>
							</Button>
						</form>
					</li>
				{/each}
			</ul>
			<p class="muted">Deleting a category keeps its albums.</p>
			<form method="POST" action="?/addCategory" class="rename" use:enhance>
				<label class="visually-hidden" for="new-category">New category</label>
				<input id="new-category" name="name" maxlength="60" placeholder="New category" required />
				<Button type="submit">Add</Button>
			</form>
			<div class="dialog-actions">
				<Button onclick={close}>Done</Button>
			</div>
		</div>
	{/snippet}
</Dialog>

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
	.create {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.filters a,
	.filters .edit {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: none;
		color: inherit;
		font: inherit;
		text-decoration: none;
		cursor: pointer;
	}
	.filters a[aria-current='page'] {
		border-color: var(--fg);
		background: var(--fg);
		color: var(--bg);
	}
	.filters .count {
		color: inherit;
		opacity: 0.6;
		font-size: 14px;
	}
	.filters .edit {
		border-style: dashed;
		color: var(--muted);
	}
	.category-list {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.category-list li {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.rename {
		display: flex;
		flex: 1;
		gap: 8px;
	}
	.rename input[name='name'] {
		flex: 1;
		min-width: 0;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.category-dialog {
		display: grid;
		gap: 12px;
	}
	.category-dialog > :global(p) {
		margin: 0;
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
		position: relative;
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
	.pill:hover,
	article:hover .pill {
		background: var(--soft);
	}
	/* The whole card opens the album (owner feedback, 18 Dec 2026): the Manage link's area is
	   stretched over the card, so there is still one link per album for screen readers. */
	.card-link::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 12px;
	}
	.card-link:focus-visible {
		outline: none;
	}
	.card-link:focus-visible::after {
		outline: 2px solid var(--fg);
		outline-offset: 4px;
	}
	.empty .create {
		justify-content: center;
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
</style>
