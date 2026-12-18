<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick, untrack } from 'svelte';
	import { dragHandle, dragHandleZone, SOURCES, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
	import { Saver } from '#lib/arrange/saver.svelte.ts';
	import { request } from '#lib/editor/request.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Dialog from '#lib/components/admin/Dialog.svelte';
	import SendDialog from '#lib/components/admin/SendDialog.svelte';
	import ExpiryPicker from '#lib/components/admin/ExpiryPicker.svelte';
	import FavouritesPanel from '#lib/components/admin/FavouritesPanel.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import MetadataChoice from '#lib/components/admin/MetadataChoice.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import PhotoGrid from '#lib/components/admin/PhotoGrid.svelte';
	import Uploader from '#lib/components/admin/Uploader.svelte';
	import { albumMeta, plural } from '#lib/format.ts';
	import { ORDER_STATUS } from '#lib/orders.ts';
	import { formatPrice } from '#lib/prices.ts';
	import { SELLING_BLOCK_MESSAGES } from '#lib/selling.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let renaming = $state<string | null>(null);

	// The portfolio switch (18 Dec 2026), through the API.
	// svelte-ignore state_referenced_locally
	let onPortfolio = $state(data.portfolio.listed);
	let portfolioBusy = $state(false);
	let portfolioError = $state('');
	async function setOnPortfolio(listed: boolean) {
		onPortfolio = listed;
		portfolioBusy = true;
		portfolioError = '';
		try {
			const res = await request<{ listed: boolean }>('PUT', `/albums/${data.album.id}/portfolio`, {
				listed
			});
			onPortfolio = res.listed;
		} catch (e) {
			onPortfolio = !listed;
			portfolioError = e instanceof Error ? e.message : 'Not changed.';
		} finally {
			portfolioBusy = false;
		}
	}
	let deleteFolderOpen = $state(false);
	let deleteAlbumOpen = $state(false);
	const unposted = $derived(data.orders.filter((o) => o.printsToPost));
	let unpublishOpen = $state(false);
	let sendOpen = $state(false);
	let sentNotice = $state('');
	const SENT_STATUS = { queued: 'Waiting to send', sent: 'Sent', failed: 'Not delivered' } as const;
	const shortDate = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

	const ACCESS_NAMES = {
		share_link: 'Anyone with the link can open it',
		pin: 'Clients need the link and its PIN',
		password: 'Clients need the link and its password',
		invite_emails: 'Only invited email addresses can open it',
		invite_link: 'It opens only from its private invite link'
	} as const;
	const thumbs = $derived(new Map(data.photos.map((p) => [p.id, p.thumbUrl])));
	let folderToDelete = $state<{ id: string; name: string; photoCount: number } | null>(null);

	// Watermark copies are made in the background: check how far along every 20 seconds.
	type Progress = { done: number; total: number } | null;
	let polled = $state<{ for: Progress; value: Progress } | null>(null);
	const watermarking = $derived(
		polled && polled.for === data.watermarking ? polled.value : data.watermarking
	);
	$effect(() => {
		const start = data.watermarking;
		if (!start || start.done >= start.total) return;
		const id = data.album.id;
		const check = async () => {
			const res = await fetch(`/api/v1/albums/${id}`).catch(() => null);
			if (!res?.ok) return;
			const body = (await res.json()) as { watermarking: Progress };
			polled = { for: start, value: body.watermarking };
			if (!body.watermarking || body.watermarking.done >= body.watermarking.total)
				clearInterval(timer);
		};
		const timer = setInterval(() => void check(), 20_000);
		return () => clearInterval(timer);
	});

	// Arranging: photo and folder moves are saved in order; the page reloads its data after.
	const saver = new Saver(() => invalidateAll());
	type FolderItem = (typeof data.folders)[number];
	let folders = $state<FolderItem[]>([]);
	let draggingFolder = $state(false);
	$effect(() => {
		const fresh = data.folders;
		untrack(() => {
			if (!draggingFolder && !saver.busy) folders = fresh;
		});
	});
	function considerFolders(e: CustomEvent<DndEvent<FolderItem>>) {
		if (e.detail.info.trigger === TRIGGERS.DRAG_STARTED) draggingFolder = true;
		if (e.detail.info.trigger === TRIGGERS.DRAG_STOPPED) draggingFolder = false;
		folders = e.detail.items;
	}
	function finalizeFolders(e: CustomEvent<DndEvent<FolderItem>>) {
		const before = folders.map((f) => f.id).join();
		folders = e.detail.items;
		if (e.detail.info.source === SOURCES.POINTER) draggingFolder = false;
		const ids = e.detail.items.map((f) => f.id);
		if (ids.join() === before && e.detail.info.source === SOURCES.KEYBOARD) return;
		saver.save({
			path: `/api/v1/albums/${data.album.id}/folders/order`,
			method: 'PUT',
			body: { folderIds: ids }
		});
	}

	const errorsFor = (name: string): Record<string, string | undefined> =>
		form && 'fields' in form && form.form === name ? (form.fields ?? {}) : {};
	const noticeFor = (name: string) =>
		form && 'notice' in form && form.form === name ? form.notice : null;

	/** Keeps the page as it is (no scroll jump) and clears the field after adding. */
	const keepPlace =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: true });
			renaming = null;
		};
</script>

<svelte:head><title>{data.album.title} · {data.businessName}</title></svelte:head>

<p class="back"><a href={resolve('dashboard')}>← Albums</a></p>

<header class="title">
	<div>
		<h1>{data.album.title}</h1>
		<p class="muted">{albumMeta(data.album)}</p>
	</div>
	<a class="design" href={resolve('/(editor)/albums/[id]/design', { id: data.album.id })}>
		{data.album.status === 'published' ? 'Edit design' : 'Design and publish'}
	</a>
</header>

{#if data.album.takenDown}
	<div class="removed">
		<Notice kind="error">
			<p>
				<strong>Removed by Delightbox.</strong> This gallery no longer opens and cannot be shared again.
				You can still see and delete the album.
			</p>
			<p>Reason: {data.album.takenDown.reason}</p>
		</Notice>
	</div>
{/if}

<div class="layout">
	<div class="main">
		<section aria-labelledby="photos-heading" class="photos">
			<h2 id="photos-heading">Photos</h2>
			{#if noticeFor('photos')}<Notice kind="ok"><p>{noticeFor('photos')}</p></Notice>{/if}
			<Uploader
				albumId={data.album.id}
				metadataRemove={data.album.metadataRemove}
				folders={data.folders}
				pendingCount={data.pendingUploads.length}
			/>
			<p class="save-status" role="status">{saver.message}</p>
			<PhotoGrid
				albumId={data.album.id}
				photos={data.photos}
				{folders}
				coverPhotoId={data.album.coverPhotoId}
				{saver}
				downloadsOn={data.album.downloadMode === 'free' ||
					(data.album.downloadMode === 'paid' && data.sellingEnabled)}
				printsOn={data.album.printOrdersEnabled && data.sellingEnabled}
			/>
		</section>

		<section aria-labelledby="folders-heading">
			<h2 id="folders-heading">Folders</h2>
			<p class="muted">
				Clients see each folder as a section of the gallery. Photos without a folder come first.
			</p>

			{#if noticeFor('folders')}<Notice kind="ok"><p>{noticeFor('folders')}</p></Notice>{/if}

			{#if folders.length}
				<ul
					class="list"
					aria-label="Folders"
					use:dragHandleZone={{ items: folders, flipDurationMs: 0, delayTouchStart: 200 }}
					onconsider={considerFolders}
					onfinalize={finalizeFolders}
				>
					{#each folders as folder (folder.id)}
						<li aria-label={folder.name}>
							<span class="handle" use:dragHandle aria-label="Drag to reorder {folder.name}">
								<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
									<path
										d="M5 3h2v2H5zm4 0h2v2H9zM5 7h2v2H5zm4 0h2v2H9zm-4 4h2v2H5zm4 0h2v2H9z"
										fill="currentColor"
									/>
								</svg>
							</span>
							{#if renaming === folder.id}
								<form method="POST" action="?/renameFolder" class="inline" use:enhance={keepPlace}>
									<input type="hidden" name="id" value={folder.id} />
									<Field
										label="Folder name"
										name="name"
										value={folder.name}
										maxlength={120}
										required
										error={errorsFor('renameFolder')._}
									/>
									<div class="row-actions">
										<Button type="submit" variant="primary">Save</Button>
										<Button variant="quiet" onclick={() => (renaming = null)}>Cancel</Button>
									</div>
								</form>
							{:else}
								<div>
									<strong>{folder.name}</strong>
									<span class="muted">{plural(folder.photoCount, 'photo')}</span>
								</div>
								<div class="row-actions">
									<Button variant="quiet" onclick={() => (renaming = folder.id)}>
										Rename<span class="visually-hidden"> {folder.name}</span>
									</Button>
									<Button
										variant="quiet"
										onclick={() => {
											folderToDelete = folder;
											deleteFolderOpen = true;
										}}
									>
										<span class="danger">Delete</span><span class="visually-hidden">
											{folder.name}
										</span>
									</Button>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}

			<form method="POST" action="?/addFolder" class="add" use:enhance={keepPlace}>
				<Field
					label="New folder"
					name="name"
					maxlength={120}
					placeholder="e.g. Getting ready"
					required
					autocomplete="off"
					error={errorsFor('addFolder')._}
				/>
				<Button type="submit">Add folder</Button>
			</form>
		</section>

		<FavouritesPanel
			albumId={data.album.id}
			enabled={data.album.favouritesEnabled}
			lists={data.favourites}
			{thumbs}
		/>
	</div>

	<aside class="side">
		<section aria-labelledby="details-heading" class="panel">
			<h2 id="details-heading">Details</h2>
			{#if noticeFor('details')}<Notice kind="ok"><p>{noticeFor('details')}</p></Notice>{/if}
			<form method="POST" action="?/details" class="stack" use:enhance>
				<Field
					label="Title"
					name="title"
					value={data.album.title}
					maxlength={200}
					required
					error={errorsFor('details').title}
				/>
				<Field
					label="Shoot date"
					hint="Optional"
					name="shootDate"
					type="date"
					value={data.album.shootDate ?? ''}
					error={errorsFor('details').shootDate}
				/>
				<Button type="submit" variant="primary">Save details</Button>
			</form>
		</section>

		<section aria-labelledby="portfolio-heading" class="panel">
			<h2 id="portfolio-heading">Portfolio</h2>
			{#if data.portfolio.inviteOnly}
				<p class="muted">Invite-only albums can't go on your portfolio.</p>
			{:else}
				<label class="switch-row">
					<input
						type="checkbox"
						checked={onPortfolio}
						disabled={portfolioBusy}
						onchange={(e) => setOnPortfolio(e.currentTarget.checked)}
					/>
					<span>Show on my portfolio</span>
				</label>
				{#if portfolioError}<Notice kind="error"><p>{portfolioError}</p></Notice>{/if}
				<p class="muted">
					{#if onPortfolio && data.album.status !== 'published'}Shows once published.{/if}
					{#if !data.portfolio.enabled}Your portfolio is switched off.{/if}
					<a href={resolve('/(app)/account/portfolio')}>Portfolio settings</a>
				</p>
			{/if}
		</section>

		<section aria-labelledby="categories-heading" class="panel">
			<h2 id="categories-heading">Categories</h2>
			<p class="muted">For finding albums on your Albums page. Clients don't see them.</p>
			{#if noticeFor('categories')}<Notice kind="ok"><p>{noticeFor('categories')}</p></Notice>{/if}
			{#if data.categories.length}
				<form
					method="POST"
					action="?/categories"
					use:enhance={() =>
						({ update }) =>
							update({ reset: false })}
					class="categories"
					onchange={async (e) => {
						const form = e.currentTarget;
						await tick();
						form.requestSubmit();
					}}
				>
					<fieldset>
						<legend class="visually-hidden">This album's categories</legend>
						{#each data.categories as c (c.id)}
							<label class="tag">
								<input
									type="checkbox"
									name="categoryId"
									value={c.id}
									checked={data.albumCategories.includes(c.id)}
								/>
								<span>{c.name}</span>
							</label>
						{/each}
					</fieldset>
					<noscript><Button type="submit">Save</Button></noscript>
				</form>
			{/if}
			<form method="POST" action="?/addCategory" class="add-category" use:enhance={keepPlace}>
				<Field
					label={data.categories.length ? 'New category' : 'Add a category'}
					name="name"
					maxlength={60}
					autocomplete="off"
					error={errorsFor('categories').name}
				/>
				<Button type="submit">Add</Button>
			</form>
		</section>

		<section aria-labelledby="metadata-heading" class="panel">
			<h2 id="metadata-heading">Metadata</h2>
			{#if noticeFor('metadata')}<Notice kind="ok"><p>{noticeFor('metadata')}</p></Notice>{/if}
			<p class="muted">
				Cameras and phones save details in each file: where and when it was taken, the camera, the
				creator. Choose what is removed from files before they upload to this album. New albums
				follow your <a href={resolve('/(app)/account/uploads')}>upload settings</a>.
			</p>
			<form
				method="POST"
				action="?/metadata"
				use:enhance={() =>
					({ update }) =>
						update({ reset: false })}
				class="stack-tight"
				onchange={async (e) => {
					const form = e.currentTarget;
					await tick();
					form.requestSubmit();
				}}
			>
				<MetadataChoice value={data.album.metadataRemove} />
				<noscript><Button type="submit">Save</Button></noscript>
			</form>
		</section>

		{#if data.album.downloadMode === 'paid' && !data.sellingEnabled}
			<section aria-labelledby="sales-heading" class="panel">
				<h2 id="sales-heading">Paid downloads, paused</h2>
				<p>
					Selling is off, so clients see these photos to view only. The album's prices are kept for
					when you <a href={resolve('/(app)/account/selling')}>turn selling back on</a>.
				</p>
			</section>
		{:else if data.album.downloadMode === 'paid'}
			<section aria-labelledby="sales-heading" class="panel">
				<h2 id="sales-heading">Paid downloads</h2>
				{#if data.album.photoPricePence !== null}
					<p>
						{formatPrice(data.album.photoPricePence)} a photo{data.album.albumPricePence !== null
							? `, or ${formatPrice(data.album.albumPricePence)} for the whole album`
							: ''}.
					</p>
				{/if}
				{#if data.sellingBlock}
					<Notice kind="info">
						<p>
							Clients can't buy right now. {SELLING_BLOCK_MESSAGES[data.sellingBlock]}
							<a href={resolve('/(app)/account/selling')}>Selling settings</a>
						</p>
					</Notice>
				{/if}
				<p class="muted">Change prices under "What can clients do?" when you edit the design.</p>
			</section>
		{/if}

		{#if data.orders.length && data.sellingEnabled}
			<section aria-labelledby="orders-heading" class="panel">
				<h2 id="orders-heading">Orders</h2>
				<ul class="orders">
					{#each data.orders as o (o.id)}
						<li>
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the resolved Orders page with its query -->
							<a href="{resolve('/(app)/orders')}?order={o.id}">#{o.number} {o.buyer}</a>
							<span class="muted">{ORDER_STATUS[o.status]} · {formatPrice(o.totalPence)}</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section aria-labelledby="watermark-heading" class="panel">
			<h2 id="watermark-heading">Watermark</h2>
			{#if noticeFor('watermark')}<Notice kind="ok"><p>{noticeFor('watermark')}</p></Notice>{/if}
			<form
				method="POST"
				action="?/watermark"
				use:enhance
				onchange={(e) => e.currentTarget.requestSubmit()}
			>
				<label class="sr" for="album-watermark">Watermark</label>
				<select id="album-watermark" name="watermarkId" value={data.album.watermarkId ?? ''}>
					<option value="">None</option>
					{#each data.watermarks as w (w.id)}<option value={w.id}>{w.name}</option>{/each}
				</select>
				<noscript><Button type="submit">Save</Button></noscript>
			</form>
			{#if watermarking && watermarking.total > 0}
				<p class="muted" role="status">
					{watermarking.done === watermarking.total
						? `All ${plural(watermarking.total, 'photo')} watermarked.`
						: `Watermarking ${watermarking.done} of ${watermarking.total}…`}
				</p>
			{/if}
			{#if data.album.watermarkId && data.album.downloadMode === 'free'}
				<p class="muted">Downloads are free, so clients can still download the clean originals.</p>
			{/if}
			{#if data.watermarks.length === 0}
				<p class="muted">
					Make one on the <a href={resolve('/(app)/account/branding')}>Branding</a> page.
				</p>
			{/if}
		</section>

		<section aria-label="Expiry" class="panel">
			<ExpiryPicker
				albumId={data.album.id}
				expiresOn={data.album.expiresOn}
				expiresAt={data.album.expiresAt}
				deletesAt={data.album.deletesAt}
				onsaved={() => void invalidateAll()}
			/>
		</section>

		<section aria-labelledby="status-heading" class="panel">
			<h2 id="status-heading">Sharing</h2>
			{#if noticeFor('sharing')}<Notice kind="ok"><p>{noticeFor('sharing')}</p></Notice>{/if}
			{#if data.galleryPath}
				<p class="muted">Published. {ACCESS_NAMES[data.album.accessMode]}.</p>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a path built on the server -->
				<a class="panel-link" href={data.galleryPath} target="_blank" rel="noopener">
					Open gallery
				</a>
				<Button variant="primary" onclick={() => (sendOpen = true)}>Send by email</Button>
				{#if sentNotice}<p role="status">{sentNotice}</p>{/if}
				{#if data.sending.sent.length}
					<details class="sent">
						<summary>
							Sent to {data.sending.sent.length}
							{data.sending.sent.length === 1 ? 'person' : 'people'}
						</summary>
						<ul>
							{#each data.sending.sent as s (s.id)}
								<li>
									<span class="email">{s.email}</span>
									<span class="muted">{SENT_STATUS[s.status]} · {shortDate(s.createdAt)}</span>
								</li>
							{/each}
						</ul>
					</details>
				{/if}
				<Button onclick={() => (unpublishOpen = true)}>Unpublish</Button>
			{:else}
				<p class="muted">This album is a draft: its gallery address opens nothing yet.</p>
				<a class="panel-link" href={resolve('/(editor)/albums/[id]/design', { id: data.album.id })}>
					Design and publish
				</a>
			{/if}
		</section>

		<section aria-labelledby="delete-heading" class="panel">
			<h2 id="delete-heading">Delete album</h2>
			<p class="muted">You can restore it from the Albums page for 30 days.</p>
			<Button onclick={() => (deleteAlbumOpen = true)}>
				<span class="danger">Delete album</span>
			</Button>
		</section>
	</aside>
</div>

<Dialog bind:open={deleteFolderOpen} title="Delete {folderToDelete?.name ?? 'folder'}?">
	{#snippet children(close)}
		<p>
			{#if folderToDelete?.photoCount}
				Its {plural(folderToDelete.photoCount, 'photo')} will stay in the album, without a folder.
			{:else}
				The folder is empty.
			{/if}
		</p>
		<form
			method="POST"
			action="?/deleteFolder"
			class="dialog-actions"
			use:enhance={() =>
				async ({ update }) => {
					deleteFolderOpen = false;
					await update();
				}}
		>
			<input type="hidden" name="id" value={folderToDelete?.id ?? ''} />
			<Button onclick={close}>Cancel</Button>
			<Button type="submit" variant="primary">Delete folder</Button>
		</form>
	{/snippet}
</Dialog>

<SendDialog
	albumId={data.album.id}
	bind:open={sendOpen}
	info={data.sending}
	onsent={async (n) => {
		sentNotice = `Sending to ${n} ${n === 1 ? 'person' : 'people'}.`;
		await invalidateAll();
	}}
/>

<Dialog bind:open={unpublishOpen} title="Unpublish {data.album.title}?">
	{#snippet children(close)}
		<p>The gallery address will stop working until you publish again. Nothing is deleted.</p>
		<form
			method="POST"
			action="?/unpublish"
			class="dialog-actions"
			use:enhance={() => {
				return async ({ update }) => {
					unpublishOpen = false;
					await update();
				};
			}}
		>
			<Button onclick={close}>Cancel</Button>
			<Button type="submit" variant="primary">Unpublish</Button>
		</form>
	{/snippet}
</Dialog>

<Dialog bind:open={deleteAlbumOpen} title="Delete {data.album.title}?">
	{#snippet children(close)}
		<p>
			Clients will no longer be able to open it. You can restore it from the Albums page for 30
			days; after that it and its photos are removed for good.
		</p>
		{#if unposted.length}
			<p class="warning">
				{plural(unposted.length, 'print order')} from this album
				{unposted.length === 1 ? 'is' : 'are'} not sent yet ({unposted
					.map((o) => `#${o.number}`)
					.join(', ')}). Their print files still download from the Orders page, and the photos are
				kept until each order is sent, refunded or cancelled.
			</p>
		{/if}
		<form method="POST" action="?/deleteAlbum" class="dialog-actions" use:enhance>
			<Button onclick={close}>Cancel</Button>
			<Button type="submit" variant="primary">Delete album</Button>
		</form>
	{/snippet}
</Dialog>

<style>
	.warning {
		font-weight: 600;
	}
	.orders {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.orders li {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		align-items: center;
		min-height: 44px;
		border-bottom: 1px solid var(--line);
	}
	.orders a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: inherit;
		font-weight: 600;
	}
	.back {
		margin: 0 0 16px;
	}
	.back a {
		color: var(--muted);
		text-decoration: none;
	}
	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		margin-bottom: 32px;
	}
	.panel-link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.sent summary {
		cursor: pointer;
	}
	.sent ul {
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 6px;
	}
	.sent li {
		display: grid;
	}
	.sent .email {
		overflow-wrap: anywhere;
	}
	.design {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 20px;
		border-radius: 999px;
		background: var(--fg);
		color: var(--bg);
		font-weight: 600;
		text-decoration: none;
	}
	.title h1 {
		overflow-wrap: anywhere;
	}
	.title p {
		margin: 0;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 340px;
		gap: 40px;
		align-items: start;
	}
	.main,
	.side {
		display: grid;
		gap: 40px;
	}
	.side {
		gap: 16px;
	}
	section {
		display: grid;
		gap: 16px;
	}
	section > :global(*) {
		margin: 0;
	}
	.panel {
		padding: 20px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg); /* solid over the page's background drawing */
		justify-items: start;
	}
	.panel form {
		width: 100%;
	}
	.stack-tight {
		display: grid;
		gap: 12px;
	}
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.list li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		padding: 12px 16px;
	}
	.list li > div:first-of-type,
	.list li > form {
		flex: 1;
		min-width: 0;
	}
	.handle {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		margin-left: -8px;
		border-radius: 8px;
		color: var(--muted);
		cursor: grab;
	}
	.handle:focus-visible {
		outline: 3px solid var(--fg);
		outline-offset: 2px;
	}
	.save-status {
		min-height: 1.5em;
		margin: 0;
		color: var(--muted);
		font-size: 13px;
	}
	.list li + li {
		border-top: 1px solid var(--line);
	}
	.list strong {
		display: block;
		overflow-wrap: anywhere;
	}
	.row-actions {
		display: flex;
		gap: 4px;
	}
	.inline {
		display: grid;
		gap: 8px;
		width: 100%;
	}
	.add {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 8px;
	}
	.add > :global(:first-child) {
		flex: 1;
		min-width: 200px;
	}
	.danger {
		color: var(--danger);
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
	@media (max-width: 860px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	#album-watermark {
		width: 100%;
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.removed {
		margin-bottom: 24px;
	}
	.categories fieldset {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.tag {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--line);
		border-radius: 999px;
		cursor: pointer;
	}
	.tag:has(input:checked) {
		border-color: var(--fg);
		background: var(--soft);
	}
	.tag input {
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--fg);
	}
	.add-category {
		display: flex;
		align-items: end;
		gap: 8px;
	}
	.add-category :global(.field) {
		flex: 1;
	}
	.switch-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		font-weight: 600;
		cursor: pointer;
	}
	.switch-row input {
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--fg);
	}
</style>
