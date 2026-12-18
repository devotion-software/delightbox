<script lang="ts" generics="D extends Pick<GalleryDesign, 'fonts'>">
	import { fontStack, type UploadedFonts } from '#lib/design/fonts.ts';
	import { LIBRARY_FONTS, type GalleryDesign } from '#lib/design/schema.ts';
	import { ApiError, request } from '#lib/editor/request.ts';
	import type { fontView } from '#lib/server/branding.ts';
	import Button from '../admin/Button.svelte';
	import Dialog from '../admin/Dialog.svelte';
	import Notice from '../admin/Notice.svelte';

	// Step 4: heading and body fonts, each choice shown in its own font. Photographers can also
	// upload their own fonts (step 15); those appear after the library fonts.

	type Font = ReturnType<typeof fontView>;
	type Props = {
		design: D;
		title: string;
		fonts: Font[];
		/** After a font is added or deleted: save, reload the page data and the preview. */
		onfontschange: () => Promise<void>;
	};
	let { design = $bindable(), title, fonts, onfontschange }: Props = $props();

	const FALLBACK = { heading: 'Playfair Display', body: 'Inter' } as const;
	const uploads = $derived<UploadedFonts>(
		Object.fromEntries(fonts.map((f) => [f.ref, { name: f.name, url: f.url, format: f.format }]))
	);
	const choices = $derived([
		...LIBRARY_FONTS.map((f) => ({ value: f, name: f })),
		...fonts.map((f) => ({ value: f.ref, name: f.name }))
	]);
	const groups = $derived([
		{ key: 'heading', legend: 'Heading font', sample: title },
		{ key: 'body', legend: 'Body font', sample: 'Thank you for having us. Enjoy your photos.' }
	] as const);
	const missing = $derived(
		[design.fonts.heading, design.fonts.body].some((f) => f.startsWith('upload:') && !uploads[f])
	);

	let file = $state<File | null>(null);
	let name = $state('');
	let licence = $state(false);
	let uploadError = $state('');
	let status = $state('');
	let busy = $state(false);
	let input = $state<HTMLInputElement>();

	function choose(event: Event) {
		const f = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
		file = f;
		uploadError = '';
		if (f && !name)
			name = f.name
				.replace(/\.[^.]+$/, '')
				.replace(/[-_]+/g, ' ')
				.slice(0, 60);
	}

	async function upload(event: SubmitEvent) {
		event.preventDefault();
		uploadError = '';
		if (!file) return void (uploadError = 'Choose a font file.');
		if (!name.trim()) return void (uploadError = 'Give the font a name.');
		if (!licence)
			return void (uploadError = 'Confirm you have a licence to use this font on the web.');
		busy = true;
		try {
			const query = new URLSearchParams({ name: name.trim(), licence: 'confirmed' });
			await request('POST', `/fonts?${query}`, undefined, {
				headers: { 'content-type': 'application/octet-stream' },
				body: file
			});
			const added = name.trim();
			file = null;
			name = '';
			licence = false;
			if (input) input.value = '';
			await onfontschange();
			status = `${added} added. Choose it above.`;
		} catch (e) {
			uploadError = e instanceof Error ? e.message : 'The font was not added.';
		} finally {
			busy = false;
		}
	}

	let toDelete = $state<Font | null>(null);
	let deleteOpen = $state(false);
	let usage = $state<{ albums: { title: string }[]; presets: { name: string }[] } | null>(null);

	async function askDelete(font: Font) {
		toDelete = font;
		usage = null;
		deleteOpen = true;
		try {
			usage = await request(`GET`, `/fonts/${font.id}/usage`);
		} catch {
			usage = { albums: [], presets: [] };
		}
	}

	async function confirmDelete(close: () => void) {
		if (!toDelete) return;
		const ref = toDelete.ref;
		busy = true;
		try {
			// This album moves to a library font straight away; the server moves the others.
			if (design.fonts.heading === ref) design.fonts.heading = FALLBACK.heading;
			if (design.fonts.body === ref) design.fonts.body = FALLBACK.body;
			await request('DELETE', `/fonts/${toDelete.id}`);
			const deleted = toDelete.name;
			close();
			await onfontschange();
			status = `${deleted} deleted.`;
		} catch (e) {
			status = e instanceof ApiError ? e.message : 'Not deleted.';
		} finally {
			busy = false;
		}
	}
</script>

{#each groups as g (g.key)}
	<fieldset>
		<legend>{g.legend}</legend>
		<div class="fonts">
			{#each choices as font (font.value)}
				<label class:on={design.fonts[g.key] === font.value}>
					<input
						type="radio"
						name="font-{g.key}"
						value={font.value}
						bind:group={design.fonts[g.key]}
					/>
					<span class="name">{font.name}</span>
					<span class="sample" style:font-family={fontStack(font.value, uploads)}>{g.sample}</span>
				</label>
			{/each}
		</div>
	</fieldset>
{/each}
{#if missing}
	<p class="muted">A font this album used has been deleted; a standard font is shown.</p>
{/if}

<section class="yours" aria-labelledby="your-fonts">
	<h3 id="your-fonts">Your fonts</h3>
	<p class="muted">
		WOFF2, WOFF, TTF or OTF, up to 500 KB. Your fonts can be used in any of your albums.
	</p>
	{#if fonts.length}
		<ul>
			{#each fonts as font (font.id)}
				<li>
					<span style:font-family={fontStack(font.ref, uploads)}>{font.name}</span>
					<Button variant="quiet" onclick={() => askDelete(font)}>
						Delete <span class="visually-hidden">{font.name}</span>
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if fonts.length < 10}
		<form class="upload" onsubmit={upload} novalidate>
			{#if uploadError}<Notice kind="error"><p>{uploadError}</p></Notice>{/if}
			<div class="file-row">
				<label class="file">
					<input
						bind:this={input}
						type="file"
						aria-label="Font file"
						accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf"
						onchange={choose}
					/>
					<span aria-hidden="true">Choose font file</span>
				</label>
				<span class="muted">{file ? file.name : 'No file chosen'}</span>
			</div>
			<div class="field">
				<label for="font-name">Font name</label>
				<input id="font-name" bind:value={name} maxlength="60" autocomplete="off" />
			</div>
			<label class="check">
				<input type="checkbox" bind:checked={licence} />
				<span>I have a licence to use this font on the web</span>
			</label>
			<div><Button type="submit" {busy}>Upload font</Button></div>
		</form>
	{:else}
		<p class="muted">You have 10 fonts, the most you can upload. Delete one to add another.</p>
	{/if}
	<p class="muted" role="status">{status}</p>
</section>

<Dialog bind:open={deleteOpen} title="Delete {toDelete?.name ?? 'font'}?">
	{#snippet children(close: () => void)}
		{#if !usage}
			<p>Checking where it is used…</p>
		{:else if usage.albums.length || usage.presets.length}
			<p>These switch to Playfair Display for headings and Inter for text:</p>
			<ul>
				{#each usage.albums as a, i (i)}<li>Album: {a.title}</li>{/each}
				{#each usage.presets as p, i (i)}<li>Preset: {p.name}</li>{/each}
			</ul>
		{:else}
			<p>No album or preset uses it.</p>
		{/if}
		<div class="actions">
			<Button onclick={close}>Cancel</Button>
			<Button variant="danger" {busy} disabled={!usage} onclick={() => confirmDelete(close)}>
				Delete font
			</Button>
		</div>
	{/snippet}
</Dialog>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 8px;
		font-weight: 600;
	}
	.fonts {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: 8px;
	}
	.fonts label {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		cursor: pointer;
	}
	.fonts label.on {
		border-color: var(--fg);
		box-shadow: inset 0 0 0 1px var(--fg);
	}
	.fonts label:focus-within {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
	.fonts input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.name {
		color: var(--muted);
		font-size: 12px;
	}
	.sample {
		overflow: hidden;
		font-size: 20px;
		line-height: 1.2;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.muted {
		margin: 0;
		color: var(--muted);
	}
	.yours {
		display: grid;
		gap: 12px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	h3 {
		margin: 0;
		font-size: 16px;
	}
	.yours ul {
		display: grid;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.yours li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 20px;
	}
	.upload {
		display: grid;
		gap: 12px;
	}
	.field {
		display: grid;
		gap: 6px;
	}
	.field label {
		font-weight: 600;
	}
	.field input:not([type='file']) {
		box-sizing: border-box;
		width: 100%;
		min-height: 44px;
		padding: 10px 14px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
	}
	.file-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.file {
		position: relative;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 20px;
		border: 1px solid var(--fg);
		border-radius: 999px;
		cursor: pointer;
	}
	.file input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}
	.file:focus-within {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 16px;
	}
</style>
