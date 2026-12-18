<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { formatPence } from '#lib/billing.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import MetadataChoice from '#lib/components/admin/MetadataChoice.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { formatBytes, plural } from '#lib/format.ts';
	import { fromDrop, fromInput, gather, type PathedFile, type Problem } from '#lib/import/drop.ts';
	import { planImport, type ImportSource, type PlannedAlbum } from '#lib/import/plan.ts';
	import { kindsFromForm, type MetadataKind } from '#lib/metadata/kinds.ts';
	import { apiCall, HttpError } from '#lib/upload/http.ts';
	import { UploadQueue, type FileSource, type UploadTarget } from '#lib/upload/queue.svelte.ts';
	import type { PageProps } from './$types';

	// Import from other platforms (owner, 18 Dec 2026): drop the zips or folders downloaded
	// from Pixieset, Pic-Time and the rest; each becomes a draft album. Everything happens in
	// this browser: zips are read here and files go up through the normal upload. Dropping the
	// same downloads again carries on in the albums they made.

	let { data }: PageProps = $props();

	let sources = $state<ImportSource[]>([]);
	let problems = $state<Problem[]>([]);
	let looseCount = $state(0);
	let reading = $state(false);
	let dragging = $state(false);
	const plan = $derived(planImport(sources));
	/** Titles the photographer edited, and albums left out, by import key. */
	const titles = new SvelteMap<string, string>();
	const left = new SvelteSet<string>();
	const chosen = $derived(plan.albums.filter((a) => !left.has(a.key)));
	const chosenBytes = $derived(chosen.reduce((n, a) => n + a.bytes, 0));
	const chosenCount = $derived(chosen.reduce((n, a) => n + a.count, 0));

	let zipInput = $state<HTMLInputElement>();
	let folderInput = $state<HTMLInputElement>();

	async function take(files: PathedFile[] | Promise<PathedFile[]>) {
		reading = true;
		try {
			const g = await gather(await files);
			// The same zip or folder dropped twice counts once.
			const have = new Set(sources.map((s) => `${s.kind}:${s.name}`));
			sources = [...sources, ...g.sources.filter((s) => !have.has(`${s.kind}:${s.name}`))];
			problems = [...problems, ...g.problems];
			looseCount += g.loose.length;
		} finally {
			reading = false;
		}
	}

	function ondrop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		if (event.dataTransfer) void take(fromDrop(event.dataTransfer));
	}

	function clearAll() {
		sources = [];
		problems = [];
		looseCount = 0;
		titles.clear();
		left.clear();
	}

	// What the import adds to the bill (step 21), from the API the uploader uses.
	let cost = $state<{ monthlyPence: number; block: { message: string } | null } | null>(null);
	$effect(() => {
		const bytes = chosenBytes;
		if (!bytes) return void (cost = null);
		const timer = setTimeout(() => {
			fetch(`/api/v1/me/billing/preview?bytes=${bytes}`)
				.then((r) => (r.ok ? r.json() : null))
				.then((body: typeof cost) => (cost = body))
				.catch(() => undefined);
		}, 300);
		return () => clearTimeout(timer);
	});

	const STARTING_POINTS = [
		{ value: 'editorial', name: 'Editorial', about: 'Large cover, centred title, flowing columns' },
		{ value: 'studio', name: 'Studio', about: 'White, side menu, even grid with file names' },
		{ value: 'cinematic', name: 'Cinematic', about: 'Dark, title on the cover, flowing rows' }
	];

	// Running the import.
	type Run = {
		key: string;
		title: string;
		count: number;
		state: 'waiting' | 'making' | 'ready' | 'failed';
		albumId: string | null;
		carriedOn: boolean;
		message: string;
	};
	let runs = $state<Run[]>([]);
	let running = $state(false);
	const queue = new UploadQueue({ onUploaded: () => undefined });

	/** Each album's files, by state, from the queue. */
	const progress = $derived.by(() => {
		// Rebuilt on every change, never changed in place.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const by = new Map<
			string,
			{ done: number; skipped: number; failed: number; sent: number; total: number; busy: number }
		>();
		for (const item of queue.items) {
			const id = item.target!.albumId;
			const p = by.get(id) ?? { done: 0, skipped: 0, failed: 0, sent: 0, total: 0, busy: 0 };
			if (item.status === 'done') p.done++;
			else if (item.status === 'skipped') p.skipped++;
			else if (item.status === 'failed') p.failed++;
			else p.busy++;
			if (item.status !== 'skipped' && item.status !== 'failed') {
				p.sent += item.status === 'done' ? item.total : item.sent;
				p.total += item.total;
			}
			by.set(id, p);
		}
		return by;
	});
	const making = $derived(runs.some((r) => r.state === 'waiting' || r.state === 'making'));
	const finished = $derived(running && !making && queue.counts.busy === 0);

	async function start(event: SubmitEvent) {
		event.preventDefault();
		const form = new FormData(event.currentTarget as HTMLFormElement);
		const picked = form.get('startingPoint');
		const point = typeof picked === 'string' ? picked : 'editorial';
		const design = point.startsWith('preset:')
			? { presetId: point.slice('preset:'.length) }
			: { startingPoint: point };
		const metadataRemove: MetadataKind[] = kindsFromForm(form) ?? data.metadataRemove;
		const albums: PlannedAlbum[] = chosen;
		runs = albums.map((a) => ({
			key: a.key,
			title: titles.get(a.key)?.trim() || a.title,
			count: a.count,
			state: 'waiting',
			albumId: null,
			carriedOn: false,
			message: ''
		}));
		running = true;
		scrollTo({ top: 0 });

		for (const [i, a] of albums.entries()) {
			const run = runs[i];
			run.state = 'making';
			try {
				const r = await apiCall<{
					album: { id: string; metadataRemove: MetadataKind[] };
					created: boolean;
					folders: { name: string; id: string }[];
				}>('POST', '/api/v1/imports', {
					key: a.key,
					title: run.title,
					folders: a.folders.map((f) => f.name),
					metadataRemove,
					...design
				});
				run.albumId = r.album.id;
				run.carriedOn = !r.created;
				run.state = 'ready';
				const target = (folderId: string | null): UploadTarget => ({
					albumId: r.album.id,
					folderId,
					metadataRemove: r.album.metadataRemove
				});
				const files: { file: FileSource; target: UploadTarget }[] = a.loose.map((f) => ({
					file: { ...f, name: f.name },
					target: target(null)
				}));
				a.folders.forEach((folder, n) => {
					const t = target(r.folders[n].id);
					for (const f of folder.files) files.push({ file: { ...f, name: f.name }, target: t });
				});
				queue.addTargeted(files);
			} catch (error) {
				run.state = 'failed';
				run.message =
					error instanceof HttpError && error.body.message
						? error.body.message
						: "This album couldn't be made. Try the import again.";
			}
		}
	}

	const busy = $derived(running && (making || queue.counts.busy > 0));
	function onbeforeunload(event: BeforeUnloadEvent) {
		if (busy) event.preventDefault();
	}
	beforeNavigate((navigation) => {
		if (
			busy &&
			navigation.type !== 'leave' &&
			!confirm('Leave and stop the import? Drop the same zips again later to carry on.')
		)
			navigation.cancel();
	});

	const albumLine = (a: PlannedAlbum) =>
		[
			a.folders.length ? plural(a.folders.length, 'folder') : null,
			plural(a.count, 'file'),
			formatBytes(a.bytes)
		]
			.filter(Boolean)
			.join(' · ');

	const SKIP_REASONS = {
		system: (n: number) => plural(n, 'computer housekeeping file'),
		empty: (n: number) => plural(n, 'empty file'),
		unreadable: (n: number) => `${plural(n, 'file')} packed in a way this browser can't open`
	};
	const skippedLines = $derived(
		(Object.keys(SKIP_REASONS) as (keyof typeof SKIP_REASONS)[])
			.map((reason) => [reason, plan.skipped.filter((s) => s.reason === reason).length] as const)
			.filter(([, n]) => n > 0)
	);
</script>

<svelte:head><title>Import albums</title></svelte:head>
<svelte:window {onbeforeunload} />

<div class="page">
	<p><a href={resolve('/(app)/dashboard')}>← Albums</a></p>
	<h1>Import albums</h1>

	{#if !running}
		<p class="lead">
			Moving from Pixieset, Pic-Time, ShootProof, Cloudspot or another platform? Download each
			gallery there as a zip, at full size (original resolution), and drop the zips here. Each
			becomes a draft album here, and folders inside become album folders.
		</p>

		<div
			class="dropzone"
			class:dragging
			role="group"
			aria-labelledby="drop-label"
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
			<p id="drop-label">
				<strong>
					{sources.length ? 'Drop more zips or folders here' : 'Drop zips or folders here'}
				</strong>
			</p>
			<p class="muted">
				If your computer unzipped the downloads, drop the folders instead. A gallery split into
				several zips is joined back into one album.
			</p>
			<div class="buttons">
				<Button
					variant={sources.length ? 'secondary' : 'primary'}
					onclick={() => zipInput?.click()}
				>
					Choose zips
				</Button>
				<Button onclick={() => folderInput?.click()}>Choose folder</Button>
			</div>
			<input
				bind:this={zipInput}
				class="visually-hidden"
				tabindex="-1"
				aria-label="Zips to import"
				type="file"
				accept=".zip,application/zip"
				multiple
				onchange={(e) => {
					void take(fromInput(Array.from(e.currentTarget.files ?? [])));
					e.currentTarget.value = '';
				}}
			/>
			<input
				bind:this={folderInput}
				class="visually-hidden"
				tabindex="-1"
				aria-label="Folder to import"
				type="file"
				webkitdirectory
				onchange={(e) => {
					void take(fromInput(Array.from(e.currentTarget.files ?? [])));
					e.currentTarget.value = '';
				}}
			/>
			{#if reading}<p role="status">Reading…</p>{/if}
		</div>

		<p class="muted small">
			Photos, videos and other files come across as they are, with their folders. Favourites,
			orders, client passwords and gallery designs can't be brought across from another platform.
		</p>

		{#each problems as p, i (i)}
			<Notice kind="error"><p><strong>{p.name}</strong>: {p.message}</p></Notice>
		{/each}
		{#if looseCount}
			<Notice>
				<p>
					{plural(looseCount, 'file')} on {looseCount === 1 ? 'its' : 'their'} own {looseCount === 1
						? 'was'
						: 'were'} left out. Put them in a folder and drop that, or add them to an album from its page.
				</p>
			</Notice>
		{/if}

		{#if plan.albums.length}
			<form class="review" onsubmit={start}>
				<section aria-labelledby="albums-heading">
					<div class="section-head">
						<h2 id="albums-heading">{plural(plan.albums.length, 'album')} to make</h2>
						<Button variant="quiet" onclick={clearAll}>Start again</Button>
					</div>
					<ul class="albums">
						{#each plan.albums as a (a.key)}
							<li class:left={left.has(a.key)}>
								<label class="include">
									<input
										type="checkbox"
										checked={!left.has(a.key)}
										onchange={(e) =>
											e.currentTarget.checked ? left.delete(a.key) : left.add(a.key)}
									/>
									<span class="visually-hidden">Import {titles.get(a.key) ?? a.title}</span>
								</label>
								<div class="album-text">
									<label class="visually-hidden" for="title-{a.key}">Album name</label>
									<input
										id="title-{a.key}"
										class="title"
										maxlength="200"
										value={titles.get(a.key) ?? a.title}
										oninput={(e) => titles.set(a.key, e.currentTarget.value)}
										disabled={left.has(a.key)}
									/>
									<p class="muted">{albumLine(a)}</p>
									<p class="muted small from">From {a.sources.join(', ')}</p>
								</div>
							</li>
						{/each}
					</ul>
					{#if skippedLines.length}
						<p class="muted small skipped">
							Left out: {skippedLines.map(([r, n]) => SKIP_REASONS[r](n)).join(', ')}.
						</p>
					{/if}
				</section>

				<section aria-labelledby="design-heading">
					<h2 id="design-heading">Design</h2>
					<p class="muted">For every new album. You can change each one later.</p>
					<fieldset>
						<legend class="visually-hidden">Starting point</legend>
						{#each STARTING_POINTS as point, i (point.value)}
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
				</section>

				<section aria-labelledby="metadata-heading">
					<h2 id="metadata-heading">Metadata</h2>
					<p class="muted">What is removed from files before they upload.</p>
					<MetadataChoice value={data.metadataRemove} />
				</section>

				<div class="go">
					<p data-testid="import-cost">
						{plural(chosenCount, 'file')} ({formatBytes(chosenBytes)})
						{#if cost}
							{cost.monthlyPence > 0
								? `add about ${formatPence(cost.monthlyPence)} a month to your bill.`
								: 'stay within your free storage.'}
						{/if}
					</p>
					{#if cost?.block}
						<p class="blocked">
							{cost.block.message}
							<a href={resolve('/(app)/account/billing')}>Billing</a>
						</p>
					{/if}
					<Button type="submit" variant="primary" disabled={!chosen.length || reading}>
						Import {plural(chosen.length, 'album')}
					</Button>
				</div>
			</form>
		{/if}
	{:else}
		<section aria-labelledby="progress-heading" class="running">
			<div role="status">
				<h2 id="progress-heading">
					{#if finished}
						Import finished
					{:else}
						Importing {plural(runs.length, 'album')} · {formatBytes(queue.bytes.sent)} of
						{formatBytes(queue.bytes.total)}
					{/if}
				</h2>
			</div>
			{#if !finished}
				<p class="muted">
					Keep this page open until it finishes. If it stops, drop the same zips or folders again to
					carry on where it left off.
				</p>
			{:else}
				<p class="muted">The albums are drafts: check them, then publish each one.</p>
			{/if}
			{#if queue.blocked}
				<div class="blocked" role="alert">
					<p>{queue.blocked} <a href={resolve('/(app)/account/billing')}>Billing</a></p>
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
			<progress
				max={Math.max(1, queue.bytes.total)}
				value={queue.bytes.sent}
				aria-label="Whole import"
			></progress>
			<div class="actions">
				{#if queue.counts.busy}
					<Button variant="quiet" onclick={() => queue.pauseAll()}>Pause</Button>
				{/if}
				{#if queue.counts.paused}
					<Button variant="quiet" onclick={() => queue.resumeAll()}>Resume</Button>
				{/if}
				{#if queue.counts.failed}
					<Button variant="quiet" onclick={() => queue.retryFailed()}>Retry failed files</Button>
				{/if}
			</div>
			<ul class="albums progress-list">
				{#each runs as run (run.key)}
					{@const p = run.albumId ? progress.get(run.albumId) : undefined}
					<li>
						<div class="album-text">
							<strong>{run.title}</strong>
							<p class="muted" data-testid="import-status">
								{#if run.state === 'waiting'}
									Waiting
								{:else if run.state === 'making'}
									Making the album
								{:else if run.state === 'failed'}
									<span class="error">{run.message}</span>
								{:else if p && p.busy}
									{p.done + p.skipped} of {plural(run.count, 'file')} · {formatBytes(p.sent)} of
									{formatBytes(p.total)}
								{:else if p}
									{[
										`${p.done} uploaded`,
										p.skipped ? `${p.skipped} already there` : '',
										p.failed ? `${p.failed} failed` : ''
									]
										.filter(Boolean)
										.join(', ')}
								{/if}
								{#if run.carriedOn && run.state === 'ready'}
									· carrying on in the album made before
								{/if}
							</p>
							{#if p?.failed}
								<details>
									<summary>Files that failed</summary>
									<ul class="failed">
										{#each queue.items.filter((i) => i.target?.albumId === run.albumId && i.status === 'failed') as item (item.id)}
											<li>{item.name}: {item.message}</li>
										{/each}
									</ul>
								</details>
							{/if}
						</div>
						{#if run.albumId}
							<a
								class="open"
								href={resolve('/(app)/albums/[id]', { id: run.albumId })}
								target="_blank"
								rel="noopener"
							>
								Open<span class="visually-hidden"> {run.title}</span>
							</a>
						{/if}
					</li>
				{/each}
			</ul>
			{#if finished}
				<p><a href={resolve('/(app)/dashboard')}>Back to Albums</a></p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: 16px;
		max-width: 760px;
	}
	h1 {
		margin: 0;
	}
	h2 {
		margin: 0 0 4px;
		font-size: 20px;
	}
	.lead {
		margin: 0;
	}
	.small {
		font-size: 14px;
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
	.buttons,
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}
	.actions {
		justify-content: flex-start;
	}
	.review {
		display: grid;
		gap: 32px;
		margin-top: 8px;
	}
	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.albums {
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.albums > li {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 12px 16px;
	}
	.albums > li + li {
		border-top: 1px solid var(--line);
	}
	.albums > li.left .album-text {
		opacity: 0.55;
	}
	.include {
		display: flex;
		padding-top: 10px;
	}
	.include input {
		flex: none;
		width: 24px;
		height: 24px;
		accent-color: var(--fg);
	}
	.album-text {
		flex: 1;
		min-width: 0;
	}
	.album-text p {
		margin: 2px 0 0;
	}
	.skipped {
		margin: 8px 0 0;
	}
	.from {
		overflow-wrap: anywhere;
	}
	.title {
		width: 100%;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		font-weight: 600;
	}
	fieldset {
		display: grid;
		gap: 8px;
		margin: 8px 0 0;
		padding: 0;
		border: 0;
	}
	.choice {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 12px 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
		cursor: pointer;
	}
	.choice input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--fg);
	}
	.choice span {
		display: grid;
	}
	.go {
		display: grid;
		justify-items: start;
		gap: 12px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	.go p {
		margin: 0;
	}
	.blocked {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		margin: 0;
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
	.running {
		display: grid;
		gap: 12px;
	}
	.running p {
		margin: 0;
	}
	.running h2 {
		margin: 0;
	}
	progress {
		width: 100%;
		height: 6px;
		accent-color: var(--fg);
	}
	.progress-list > li {
		align-items: center;
	}
	.error {
		color: var(--danger);
	}
	.open {
		flex: none;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 999px;
		text-decoration: none;
	}
	.open:hover {
		background: var(--soft);
	}
	.failed {
		margin: 4px 0 0;
		padding-left: 20px;
		font-size: 14px;
	}
	details summary {
		min-height: 24px;
		cursor: pointer;
	}
</style>
