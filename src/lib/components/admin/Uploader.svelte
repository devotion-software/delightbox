<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { formatPence } from '#lib/billing.ts';
	import { formatBytes, plural } from '#lib/format.ts';
	import { UploadQueue, type UploadItem } from '#lib/upload/queue.svelte.ts';
	import { describeRemoval } from '#lib/metadata/kinds.ts';
	import type { MetadataKind } from '#lib/metadata/kinds.ts';
	import { isAppleTouchDevice } from '#lib/upload/device.ts';
	import Button from './Button.svelte';

	type Props = {
		albumId: string;
		/** The kinds of metadata this album removes (17 Dec 2026). */
		metadataRemove: MetadataKind[];
		folders: { id: string; name: string }[];
		pendingCount: number;
	};
	let { albumId, metadataRemove, folders, pendingCount }: Props = $props();

	let folderId = $state('');
	let dragging = $state(false);
	let input = $state<HTMLInputElement>();
	// iOS turns photos picked from the Photo Library into JPEGs before the page gets them, and
	// no web page can stop it (18 Dec 2026). Files picked in the Files app arrive as they are.
	let appleTouch = $state(false);
	onMount(() => {
		appleTouch = isAppleTouchDevice(navigator);
	});
	const inputId = $props.id();

	// Refresh the photo grid once uploads have been quiet for a moment, not after every file.
	let refresh: ReturnType<typeof setTimeout> | undefined;
	const queue = new UploadQueue({
		get albumId() {
			return albumId;
		},
		metadataRemove: () => metadataRemove,
		folderId: () => folderId || null,
		onUploaded: () => {
			clearTimeout(refresh);
			refresh = setTimeout(() => void invalidateAll(), 800);
		}
	});

	// What the chosen photos add to the bill (step 21), from the API native apps use too.
	let cost = $state<{
		count: number;
		bytes: number;
		monthlyPence: number;
		block: { code: string; message: string } | null;
	} | null>(null);
	async function preview(list: File[]) {
		const bytes = list.reduce((t, f) => t + f.size, 0);
		try {
			const res = await fetch(`/api/v1/me/billing/preview?bytes=${bytes}`);
			if (!res.ok) return;
			const body = (await res.json()) as {
				monthlyPence: number;
				block: { code: string; message: string } | null;
			};
			cost = { count: list.length, bytes, monthlyPence: body.monthlyPence, block: body.block };
		} catch {
			// Only a preview: uploads go ahead without it.
		}
	}

	function add(files: FileList | null | undefined) {
		if (!files?.length) return;
		const list = Array.from(files);
		void preview(list);
		queue.add(list);
	}

	function ondrop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		add(event.dataTransfer?.files);
	}

	const statusText = (item: UploadItem) => {
		switch (item.status) {
			case 'waiting':
			case 'queued':
				return 'Waiting';
			case 'preparing':
				return 'Preparing';
			case 'uploading':
				return `${Math.floor((item.sent / Math.max(1, item.total)) * 100)}%`;
			case 'finishing':
				return 'Checking';
			case 'done':
				return 'Uploaded';
			case 'skipped':
				return item.message;
			case 'paused':
				return 'Paused';
			case 'failed':
				return item.message;
		}
	};

	// Leaving the page stops uploads in progress: ask first.
	function onbeforeunload(event: BeforeUnloadEvent) {
		if (queue.counts.busy > 0) event.preventDefault();
	}
</script>

<svelte:window {onbeforeunload} />

<div class="uploader">
	{#if pendingCount > 0 && queue.counts.total === 0}
		<div class="pending" role="status">
			<p>
				{plural(pendingCount, 'upload')} from an earlier visit did not finish. Add the same files again
				to carry on where they stopped.
			</p>
			<form method="POST" action="?/cancelPending" use:enhance>
				<Button type="submit" variant="quiet">Cancel them</Button>
			</form>
		</div>
	{/if}

	<div
		class="dropzone"
		class:dragging
		role="group"
		aria-labelledby="{inputId}-label"
		ondragenter={(e) => {
			e.preventDefault();
			dragging = true;
		}}
		ondragover={(e) => e.preventDefault()}
		ondragleave={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dragging = false;
		}}
		{ondrop}
	>
		<p id="{inputId}-label"><strong>Drag photos and files here</strong></p>
		<p class="muted">
			Any file up to 100 GB. Photos and videos get a preview where this browser can make one.
		</p>
		{#if appleTouch}
			<p class="muted" data-testid="ios-originals">
				On iPhone and iPad, photos picked from your Photo Library are turned into JPEGs. To upload
				your originals, tap Choose files, then Choose Files, and pick them in the Files app.
			</p>
		{/if}
		<p class="muted">
			Metadata: {describeRemoval(metadataRemove)} (<a href="#metadata-heading">change</a>).
		</p>
		<p class="muted">
			Storage above your free 1 GB costs 5p per GB a month (<a
				href={resolve('/(app)/account/billing')}
			>
				billing
			</a>).
		</p>
		<input
			bind:this={input}
			id={inputId}
			class="visually-hidden"
			tabindex="-1"
			aria-label="Photos and files to upload"
			type="file"
			multiple
			onchange={(e) => {
				add(e.currentTarget.files);
				e.currentTarget.value = '';
			}}
		/>
		<Button variant="primary" onclick={() => input?.click()}>Choose files</Button>
		{#if folders.length}
			<label class="folder">
				<span>Add to</span>
				<select bind:value={folderId}>
					<option value="">No folder</option>
					{#each folders as folder (folder.id)}
						<option value={folder.id}>{folder.name}</option>
					{/each}
				</select>
			</label>
		{/if}
	</div>

	{#if queue.counts.total}
		<section class="queue" aria-label="Uploads">
			{#if cost}
				<p class="cost" data-testid="upload-cost">
					{plural(cost.count, 'photo')} ({formatBytes(cost.bytes)})
					{cost.monthlyPence > 0
						? `${cost.count === 1 ? 'adds' : 'add'} about ${formatPence(cost.monthlyPence)} a month to your bill.`
						: `${cost.count === 1 ? 'stays' : 'stay'} within your free storage.`}
				</p>
				{#if cost.block && !queue.blocked}
					<p class="blocked" data-testid="upload-warning">
						{cost.block.message}
						{cost.block.code === 'spending_cap' && cost.count > 1
							? 'Photos that fit within it are uploaded; the rest are paused.'
							: ''}
						<a href={resolve('/(app)/account/billing')}>Billing</a>
					</p>
				{/if}
			{/if}
			{#if queue.blocked}
				<div class="blocked" role="alert">
					<p>
						{queue.blocked}
						<a href={resolve('/(app)/account/billing')}>Billing</a>
					</p>
					<Button
						onclick={() => {
							queue.retryFailed();
							queue.resumeAll();
						}}
					>
						Try again
					</Button>
				</div>
			{/if}
			<div class="summary">
				<p role="status">
					{#if queue.counts.busy}
						Uploading {plural(queue.counts.busy, 'photo')} · {formatBytes(queue.bytes.sent)} of
						{formatBytes(queue.bytes.total)}
					{:else}
						{plural(queue.counts.done, 'photo')} uploaded{queue.counts.skipped
							? `, ${queue.counts.skipped} already here`
							: ''}{queue.counts.failed ? `, ${queue.counts.failed} failed` : ''}{queue.counts
							.paused
							? `, ${queue.counts.paused} paused`
							: ''}
					{/if}
				</p>
				<div class="actions">
					{#if queue.counts.busy}
						<Button variant="quiet" onclick={() => queue.pauseAll()}>Pause all</Button>
					{/if}
					{#if queue.counts.paused}
						<Button variant="quiet" onclick={() => queue.resumeAll()}>Resume all</Button>
					{/if}
					{#if queue.counts.failed}
						<Button variant="quiet" onclick={() => queue.retryFailed()}>Retry failed</Button>
					{/if}
					{#if !queue.counts.busy}
						<Button variant="quiet" onclick={() => queue.clearFinished()}>Clear list</Button>
					{/if}
				</div>
			</div>
			<progress
				max={Math.max(1, queue.bytes.total)}
				value={queue.bytes.sent}
				aria-label="All uploads"
			></progress>
			<ul>
				{#each queue.items as item (item.id)}
					<li class={item.status}>
						<span class="name">{item.name}</span>
						<span class="state">{statusText(item)}</span>
						{#if item.note}<span class="note">{item.note}</span>{/if}
						{#if item.status === 'uploading' || item.status === 'preparing'}
							<progress
								max={Math.max(1, item.total)}
								value={item.sent}
								aria-label="{item.name} progress"
							></progress>
						{/if}
						<span class="item-actions">
							{#if item.active || item.status === 'waiting' || item.status === 'queued'}
								<Button variant="quiet" onclick={() => queue.pause(item)}>
									Pause<span class="visually-hidden"> {item.name}</span>
								</Button>
							{:else if item.status === 'paused' || (item.status === 'failed' && item.canRetry)}
								<Button variant="quiet" onclick={() => queue.resume(item)}>
									{item.status === 'paused' ? 'Resume' : 'Retry'}<span class="visually-hidden">
										{item.name}
									</span>
								</Button>
							{/if}
							{#if item.status !== 'done' && item.status !== 'skipped'}
								<Button variant="quiet" onclick={() => void queue.cancel(item)}>
									Cancel<span class="visually-hidden"> {item.name}</span>
								</Button>
							{/if}
						</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

<style>
	.uploader {
		display: grid;
		gap: 16px;
	}
	.pending {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 12px 16px;
		border-radius: 12px;
		background: var(--soft);
	}
	.pending p {
		margin: 0;
	}
	.dropzone {
		display: grid;
		place-items: center;
		gap: 8px;
		padding: 40px 24px;
		border: 1px dashed var(--line);
		border-radius: 12px;
		text-align: center;
	}
	.dropzone.dragging {
		border-color: var(--fg);
		background: var(--soft);
	}
	.dropzone p {
		margin: 0;
	}
	.folder {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 4px;
	}
	select {
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.queue {
		display: grid;
		gap: 8px;
	}
	.summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.summary p {
		margin: 0;
	}
	.actions,
	.item-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	progress {
		width: 100%;
		height: 6px;
		accent-color: var(--fg);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
		max-height: 360px;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 4px 12px;
		padding: 6px 8px 6px 16px;
	}
	li + li {
		border-top: 1px solid var(--line);
	}
	li progress {
		grid-column: 1 / -1;
		grid-row: 2;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.state {
		color: var(--muted);
		font-size: 13px;
	}
	.note {
		grid-column: 1 / -1;
		color: var(--muted);
		font-size: 13px;
	}
	.failed .state {
		color: var(--danger);
	}
	@media (max-width: 640px) {
		li {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.item-actions {
			grid-column: 1 / -1;
		}
	}
	.cost {
		margin: 0 0 8px;
	}
	.blocked {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		margin: 0 0 12px;
		padding: 12px 16px;
		border-radius: 12px;
		background: var(--danger-soft);
		color: var(--danger);
	}
	.blocked p {
		margin: 0;
	}
	.blocked a {
		color: inherit;
		font-weight: 600;
	}
</style>
