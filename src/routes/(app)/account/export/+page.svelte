<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatBytes, plural } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const photos = $derived(data.albums.reduce((n, a) => n + (a.takenDown ? 0 : a.photoCount), 0));
</script>

<svelte:head><title>Export · {data.appName}</title></svelte:head>

<div class="page">
	<h1>Export</h1>
	<p class="muted">
		Your photos and records are yours. Download them whenever you like, to keep a copy or to move
		somewhere else.
	</p>

	<section aria-labelledby="all-heading">
		<h2 id="all-heading">Everything</h2>
		<p>
			One zip with every original file ({plural(photos, 'file')}, {formatBytes(data.totalBytes)}) in
			its album and folder, plus your account data.
		</p>
		<a class="button primary" href={resolve('/api/v1/me/export')} download>Download everything</a>
		<p class="muted">
			If a large download stops, resume it from your browser's downloads list. Files added in the
			last few minutes may need to finish processing before a download can resume. For very large
			accounts, downloading album by album is easier.
		</p>
	</section>

	<section aria-labelledby="data-heading">
		<h2 id="data-heading">Account data only</h2>
		<p>
			Albums, clients' favourites, orders, price list and bills as spreadsheets and one JSON file,
			with your logo and fonts. It holds your clients' names, emails and addresses, so keep it safe.
		</p>
		<a class="button" href={resolve('/api/v1/me/export?include=data')} download>
			Download account data
		</a>
	</section>

	{#if data.prints}
		<section aria-labelledby="prints-heading">
			<h2 id="prints-heading">Print JPEGs</h2>
			<p>
				The {plural(data.prints, 'JPEG')} you uploaded to print from ({formatBytes(
					data.printBytes
				)}).
			</p>
			<a class="button" href={resolve('/api/v1/me/export?include=prints')} download>
				Download print JPEGs
			</a>
		</section>
	{/if}

	<section aria-labelledby="albums-heading">
		<h2 id="albums-heading">Album by album</h2>
		{#if data.albums.length}
			<ul>
				{#each data.albums as album (album.id)}
					<li>
						<div>
							<strong>{album.title}</strong>
							<span class="muted">
								{#if album.takenDown}
									Removed by {data.appName}, so its photos can't be downloaded
								{:else}
									{plural(album.photoCount, 'file')}, {formatBytes(album.bytes)}
								{/if}
							</span>
						</div>
						{#if album.photoCount && !album.takenDown}
							<a
								class="button"
								href={resolve('/api/v1/albums/[id]/export', { id: album.id })}
								download
							>
								Download<span class="visually-hidden"> {album.title}</span>
							</a>
						{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">No albums yet.</p>
		{/if}
		<p class="muted">Albums in Recently deleted aren't included. Restore one first to export it.</p>
	</section>
</div>

<style>
	.page {
		max-width: 680px;
	}
	section {
		margin-top: 40px;
		display: grid;
		gap: 16px;
		justify-items: start;
	}
	section > :global(*) {
		margin: 0;
	}
	ul {
		width: 100%;
		padding: 0;
		list-style: none;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 14px 16px;
	}
	li + li {
		border-top: 1px solid var(--line);
	}
	li strong {
		display: block;
		overflow-wrap: anywhere;
	}
	.button {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 20px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--bg);
		font-weight: 600;
		text-decoration: none;
	}
	.button:hover {
		background: var(--soft);
	}
	.page .primary {
		border-color: var(--fg);
		background: var(--fg);
		color: var(--bg);
	}
	.primary:hover {
		opacity: 0.88;
	}
</style>
