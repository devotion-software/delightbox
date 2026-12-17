<script lang="ts">
	import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '#lib/components/admin/Button.svelte';
	import Dialog from '#lib/components/admin/Dialog.svelte';
	import AccessStep from '#lib/components/editor/AccessStep.svelte';
	import ActionsStep from '#lib/components/editor/ActionsStep.svelte';
	import ColoursStep from '#lib/components/editor/ColoursStep.svelte';
	import FontsStep from '#lib/components/editor/FontsStep.svelte';
	import LayoutStep from '#lib/components/editor/LayoutStep.svelte';
	import OrganiseStep from '#lib/components/editor/OrganiseStep.svelte';
	import PageStep from '#lib/components/editor/PageStep.svelte';
	import Preview from '#lib/components/editor/Preview.svelte';
	import StartStep from '#lib/components/editor/StartStep.svelte';
	import { allFontFaces, uploadedFontFaces } from '#lib/design/fonts.ts';
	import type { GalleryDesign } from '#lib/design/schema.ts';
	import { Autosave } from '#lib/editor/autosave.svelte.ts';
	import { request } from '#lib/editor/request.ts';
	import { STEPS, stepIndex, type PreviewMessage } from '#lib/editor/steps.ts';
	import type { PageProps } from './$types';

	// The album editor: one question at a time on the left, the gallery as clients will see it
	// on the right. Design changes show at once and save shortly after; the last step publishes.

	let { data }: PageProps = $props();
	const albumId = $derived(data.album.id);

	// svelte-ignore state_referenced_locally
	let design = $state<GalleryDesign>(structuredClone(data.album.design));
	// svelte-ignore state_referenced_locally
	const saver = new Autosave<GalleryDesign>(data.album.design, (d) =>
		request('PUT', `/albums/${data.album.id}/design`, d)
	);

	let preview = $state<{ send: (message: PreviewMessage) => void }>();
	// The photographer's uploaded fonts, so the font step can show each in its own font.
	const uploads = $derived(
		Object.fromEntries(
			data.fonts.map((f) => [f.ref, { name: f.name, url: f.url, format: f.format }])
		)
	);
	const sendDesign = () => preview?.send({ type: 'design', design: $state.snapshot(design) });
	$effect(() => {
		const snapshot = $state.snapshot(design);
		preview?.send({ type: 'design', design: snapshot });
		saver.changed(snapshot);
	});

	/** After folders, the cover or presets change: reload the data and the preview. */
	async function changed() {
		await saver.flush();
		await invalidateAll();
		preview?.send({ type: 'reload' });
	}

	const index = $derived(stepIndex(page.url.searchParams.get('step')));
	const step = $derived(STEPS[index]);
	const href = (i: number) =>
		`${resolve('/(editor)/albums/[id]/design', { id: albumId })}?step=${STEPS[i].key}`;
	const last = $derived(index === STEPS.length - 1);
	const published = $derived(data.album.status === 'published');

	// Leaving: save first; warn if the browser is closing with changes unsaved.
	beforeNavigate((nav) => {
		if (nav.to?.url.pathname === page.url.pathname || !saver.dirty) return;
		if (nav.type === 'leave') {
			nav.cancel();
			return;
		}
		nav.cancel();
		const to = nav.to!.url;
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- a URL SvelteKit already resolved
		void saver.flush().then(() => goto(to));
	});

	// Publishing
	let publishing = $state(false);
	let publishError = $state('');
	async function publish() {
		publishing = true;
		publishError = '';
		try {
			await saver.flush();
			if (saver.status === 'failed') throw new Error(saver.error);
			await request('POST', `/albums/${albumId}/publish`);
			await invalidateAll();
		} catch (e) {
			publishError = e instanceof Error ? e.message : 'Not published.';
		} finally {
			publishing = false;
		}
	}

	// Presets
	let presetOpen = $state(false);
	let presetName = $state('');
	let presetNotice = $state('');
	let presetError = $state('');
	async function savePreset(close: () => void) {
		presetError = '';
		try {
			await request('POST', '/presets', { name: presetName, design: $state.snapshot(design) });
			close();
			presetNotice = `Saved as “${presetName}”.`;
			presetName = '';
			await invalidateAll();
		} catch (e) {
			presetError = e instanceof Error ? e.message : 'Not saved.';
		}
	}

	let showPreview = $state(false);
	const saveLabel = $derived(
		{
			saved: 'All changes saved',
			waiting: 'Saving…',
			saving: 'Saving…',
			failed: `Not saved: ${saver.error}`
		}[saver.status]
	);
	const looseCount = $derived(data.photos.filter((p) => !p.folderId).length);
</script>

<svelte:head>
	<title>{step.question} · {data.album.title}</title>
	<!-- Every library font and the photographer's uploaded ones: rules we build from our own tables and checked addresses, no photographer text. -->
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html `<style>${allFontFaces()}\n${uploadedFontFaces(uploads)}</style>`}
</svelte:head>

<main class="editor" aria-label="Album editor">
	<section class="panel" aria-labelledby="question">
		<div>
			<a class="back" href={resolve('/(app)/albums/[id]', { id: albumId })}>← Album</a>
			<h1>{data.album.title}</h1>
		</div>

		<nav aria-label="Editor steps">
			<p class="muted">Step {index + 1} of {STEPS.length}</p>
			<ol class="bars">
				{#each STEPS as s, i (s.key)}
					<li>
						<!-- eslint-disable svelte/no-navigation-without-resolve -- href() uses resolve() -->
						<a
							href={href(i)}
							aria-label="Step {i + 1}: {s.question}"
							aria-current={i === index ? 'step' : undefined}
							class:done={i <= index}
						>
							<span></span>
						</a>
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
					</li>
				{/each}
			</ol>
		</nav>

		<h2 id="question">{step.question}</h2>

		<div class="body">
			{#if step.key === 'organise'}
				<OrganiseStep
					{albumId}
					folders={data.folders}
					{looseCount}
					{changed}
					show={(id: string) => preview?.send({ type: 'scrollTo', id })}
				/>
			{:else if step.key === 'start'}
				<StartStep bind:design presets={data.presets} {changed} />
			{:else if step.key === 'colours'}
				<ColoursStep bind:design brandColour={data.brandColour} />
			{:else if step.key === 'fonts'}
				<FontsStep
					bind:design
					title={data.album.title}
					fonts={data.fonts}
					onfontschange={changed}
				/>
			{:else if step.key === 'layout'}
				<LayoutStep bind:design />
			{:else if step.key === 'page'}
				<PageStep
					bind:design
					{albumId}
					photos={data.photos}
					cover={{
						photoId: data.album.coverPhotoId,
						focalX: data.album.coverFocalX,
						focalY: data.album.coverFocalY
					}}
					{changed}
					focalMoved={(x: number, y: number) => preview?.send({ type: 'focal', x, y })}
				/>
			{:else if step.key === 'access'}
				<AccessStep
					albumId={data.album.id}
					path={data.galleryPath}
					{published}
					access={data.access}
				/>
			{:else}
				<ActionsStep
					{albumId}
					settings={data.album}
					publishedPath={published ? data.galleryPath : null}
					sending={data.sending}
					watermarks={data.watermarks}
					sellingBlock={data.sellingBlock}
					hasPrintSizes={data.hasPrintSizes}
					defaultPrices={data.defaultPrices}
					onsaved={changed}
				/>
			{/if}
		</div>

		<div class="foot">
			<p class="save" role="status" class:failed={saver.status === 'failed'}>{saveLabel}</p>
			{#if presetNotice}<p class="muted" role="status">{presetNotice}</p>{/if}
			{#if publishError}<p class="error" role="alert">{publishError}</p>{/if}
			<div class="buttons">
				{#if index > 0}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href() uses resolve() -->
					<a class="step-link secondary" href={href(index - 1)}>Back</a>
				{:else}
					<span></span>
				{/if}
				<button type="button" class="link" onclick={() => (presetOpen = true)}>
					Save as preset
				</button>
				{#if !last}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href() uses resolve() -->
					<a class="step-link primary" href={href(index + 1)}>Next</a>
				{:else if published}
					<a class="step-link primary" href={resolve('/(app)/albums/[id]', { id: albumId })}>
						Done
					</a>
				{:else}
					<Button variant="primary" busy={publishing} onclick={publish}>Publish album</Button>
				{/if}
			</div>
			<button type="button" class="show-preview" onclick={() => (showPreview = true)}>
				Show preview
			</button>
		</div>
	</section>

	<section class="preview" class:open={showPreview} aria-label="Preview">
		<button type="button" class="close-preview" onclick={() => (showPreview = false)}>
			Close preview
		</button>
		<Preview bind:this={preview} {albumId} onready={sendDesign} />
	</section>
</main>

<Dialog bind:open={presetOpen} title="Save as preset">
	{#snippet children(close: () => void)}
		<form
			class="preset"
			onsubmit={(e) => {
				e.preventDefault();
				void savePreset(close);
			}}
		>
			<p class="muted">Keep this design to use for other albums.</p>
			<label for="preset-name">Name</label>
			<input id="preset-name" bind:value={presetName} maxlength="80" required />
			{#if presetError}<p class="error" role="alert">{presetError}</p>{/if}
			<div class="dialog-actions">
				<Button onclick={close}>Cancel</Button>
				<Button type="submit" variant="primary">Save preset</Button>
			</div>
		</form>
	{/snippet}
</Dialog>

<style>
	.editor {
		display: flex;
		height: 100vh;
		height: 100dvh;
	}
	.panel {
		display: flex;
		flex: 0 0 min(480px, 40%);
		flex-direction: column;
		gap: 20px;
		box-sizing: border-box;
		padding: 28px 32px 20px;
		overflow-y: auto;
		border-right: 1px solid var(--line);
	}
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
		color: var(--muted);
		text-decoration: none;
	}
	.back:hover {
		color: var(--fg);
	}
	h1 {
		margin: 0;
		font-size: 22px;
	}
	h2 {
		margin: 0;
		font-family: 'Cormorant Garamond DB', Georgia, serif;
		font-size: 34px;
		font-weight: 500;
		line-height: 1.15;
	}
	.muted {
		margin: 0;
		color: var(--muted);
	}
	.bars {
		display: flex;
		gap: 4px;
		margin: 4px 0 0;
		padding: 0;
		list-style: none;
	}
	.bars li {
		flex: 1;
	}
	.bars a {
		display: flex;
		align-items: center;
		height: 44px;
	}
	.bars span {
		display: block;
		width: 100%;
		height: 4px;
		border-radius: 2px;
		background: var(--line);
	}
	.bars a.done span {
		background: var(--fg);
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.foot {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-top: auto;
		padding-top: 12px;
	}
	.save {
		margin: 0;
		color: var(--muted);
		font-size: 13px;
	}
	.save.failed,
	.error {
		color: var(--danger);
	}
	.buttons {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.step-link {
		display: inline-flex;
		align-items: center;
		height: 48px;
		padding: 0 24px;
		border: 1px solid var(--line);
		border-radius: 24px;
		color: var(--fg);
		font-weight: 600;
		text-decoration: none;
	}
	.step-link.primary {
		border-color: var(--fg);
		background: var(--fg);
		color: var(--bg);
	}
	.link {
		min-height: 44px;
		padding: 0 8px;
		border: 0;
		background: none;
		color: var(--fg);
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}
	.preview {
		flex: 1;
		min-width: 0;
	}
	.show-preview,
	.close-preview {
		display: none;
	}
	.preset {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.preset input {
		height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 8px;
	}

	/* Phones and narrow windows: the questions fill the screen; the preview opens over them. */
	@media (max-width: 899px) {
		.editor {
			display: block;
			height: auto;
		}
		.panel {
			min-height: 100dvh;
			padding: 20px 16px;
			border: 0;
		}
		h2 {
			font-size: 28px;
		}
		.preview {
			display: none;
		}
		.preview.open {
			position: fixed;
			inset: 0;
			z-index: 10;
			display: flex;
			flex-direction: column;
			background: var(--soft);
		}
		.show-preview,
		.close-preview {
			display: block;
			min-height: 44px;
			border: 1px solid var(--line);
			border-radius: 22px;
			background: var(--bg);
			color: var(--fg);
			font: inherit;
			cursor: pointer;
		}
		.close-preview {
			margin: 12px 16px 0;
		}
		.preview.open :global(.preview) {
			flex: 1;
		}
	}
</style>
