<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { dragHandle, dragHandleZone, SOURCES, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
	import Button from '#lib/components/admin/Button.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import Choice from '#lib/components/editor/Choice.svelte';
	import ColoursStep from '#lib/components/editor/ColoursStep.svelte';
	import FontsStep from '#lib/components/editor/FontsStep.svelte';
	import Slider from '#lib/components/editor/Slider.svelte';
	import PortfolioView from '#lib/components/portfolio/PortfolioView.svelte';
	import { startingDesign, STARTING_POINTS } from '#lib/design/starting-points.ts';
	import { ApiError, request } from '#lib/editor/request.ts';
	import { INTRO_MAX, lookFromDesign, type PortfolioSettings } from '#lib/portfolio/schema.ts';
	import type { PageProps } from './$types';

	// Account → Portfolio (owner, 18 Dec 2026): switch it on, choose and order albums, style it
	// with a live preview. Everything saves through the API native apps use (rule 6).

	let { data }: PageProps = $props();
	type Portfolio = typeof data.portfolio;
	type Album = (typeof data.albums)[number];

	// svelte-ignore state_referenced_locally
	let enabled = $state(data.portfolio.enabled);
	// svelte-ignore state_referenced_locally
	let settings = $state<PortfolioSettings>(structuredClone(data.portfolio.settings));
	// svelte-ignore state_referenced_locally
	let saved = $state(JSON.stringify(data.portfolio.settings));
	// svelte-ignore state_referenced_locally
	let listed = $state<{ id: string }[]>(data.portfolio.albumIds.map((id) => ({ id })));
	const dirty = $derived(JSON.stringify(settings) !== saved);

	let errors = $state<Record<string, string>>({});
	let notice = $state('');
	let switchError = $state('');
	let albumsStatus = $state('');
	let busy = $state('');

	const byId = $derived(new Map(data.albums.map((a) => [a.id, a])));
	const listedAlbums = $derived(listed.flatMap((l) => byId.get(l.id) ?? []));
	const others = $derived(data.albums.filter((a) => !listed.some((l) => l.id === a.id)));
	const address = $derived(`${data.origin}${data.portfolio.address}`);
	const shows = (a: Album) => a.published && !a.expired && !a.takenDown && !a.inviteOnly;

	/** Why a listed album isn't showing right now. */
	function note(a: Album) {
		if (a.takenDown) return 'Taken down';
		if (!a.published) return 'Shows once published';
		if (a.expired) return 'Expired: not shown';
		return a.locked ? 'Private: asks for its PIN or password' : '';
	}

	// The preview: listed albums as visitors would see them.
	let previewCategory = $state<string | null>(null);
	const previewAlbums = $derived(
		listedAlbums.filter(shows).map((a) => ({
			id: a.id,
			title: a.title,
			shootDate: a.shootDate,
			path: null,
			locked: a.locked,
			cover: a.cover?.url
				? { url: a.cover.url, focalX: a.cover.focalX, focalY: a.cover.focalY }
				: null
		}))
	);
	const previewCategories = $derived(
		settings.showCategories
			? data.categories
					.map((c) => ({
						...c,
						albumIds: previewAlbums
							.filter((a) => byId.get(a.id)?.categoryIds.includes(c.id))
							.map((a) => a.id)
					}))
					.filter((c) => c.albumIds.length)
			: []
	);
	const uploads = $derived(
		Object.fromEntries(
			data.fonts.map((f) => [f.ref, { name: f.name, url: f.url, format: f.format }])
		)
	);

	function messageOf(e: unknown, fallback: string) {
		return e instanceof Error ? e.message : fallback;
	}

	async function setEnabled(on: boolean) {
		busy = 'switch';
		switchError = '';
		try {
			const res = await request<{ portfolio: Portfolio }>('PATCH', '/me/portfolio', {
				enabled: on
			});
			enabled = res.portfolio.enabled;
		} catch (e) {
			switchError = messageOf(e, 'Not changed.');
		} finally {
			busy = '';
		}
	}

	async function saveAlbums(next: { id: string }[]) {
		const before = listed;
		listed = next;
		albumsStatus = 'Saving…';
		try {
			const res = await request<{ portfolio: Portfolio }>('PUT', '/me/portfolio/albums', {
				albumIds: next.map((l) => l.id)
			});
			listed = res.portfolio.albumIds.map((id) => ({ id }));
			albumsStatus = 'Saved.';
		} catch (e) {
			listed = before;
			albumsStatus = messageOf(e, 'Not saved.');
		}
	}

	const add = (id: string) => saveAlbums([...listed, { id }]);
	const remove = (id: string) => saveAlbums(listed.filter((l) => l.id !== id));
	function move(i: number, by: number) {
		const next = [...listed];
		const [item] = next.splice(i, 1);
		next.splice(i + by, 0, item);
		void saveAlbums(next);
	}

	let dragging = $state(false);
	function consider(e: CustomEvent<DndEvent<{ id: string }>>) {
		if (e.detail.info.trigger === TRIGGERS.DRAG_STARTED) dragging = true;
		listed = e.detail.items;
	}
	function finalize(e: CustomEvent<DndEvent<{ id: string }>>) {
		if (e.detail.info.source === SOURCES.POINTER) dragging = false;
		void saveAlbums(e.detail.items);
	}

	/** Takes the look from a starting point or preset; saved with the rest. */
	function startFrom(design: Parameters<typeof lookFromDesign>[0]) {
		settings = { ...settings, ...structuredClone(lookFromDesign(design)) };
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		busy = 'save';
		errors = {};
		notice = '';
		try {
			const res = await request<{ portfolio: Portfolio }>('PATCH', '/me/portfolio', { settings });
			settings = structuredClone(res.portfolio.settings);
			saved = JSON.stringify(res.portfolio.settings);
			notice = 'Saved.';
		} catch (e) {
			if (e instanceof ApiError && e.issues.length)
				errors = Object.fromEntries(e.issues.map((i) => [i.path.join('.') || 'form', i.message]));
			else errors = { form: messageOf(e, 'Not saved.') };
		} finally {
			busy = '';
		}
	}

	const STARTING_NAMES = { editorial: 'Editorial', studio: 'Studio', cinematic: 'Cinematic' };
</script>

<svelte:head><title>Portfolio · {data.studio.name}</title></svelte:head>

<div class="page">
	<div class="settings">
		<h1>Portfolio</h1>
		<p class="muted">
			A public page of the albums you choose, at
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- your public portfolio's address -->
			<a href={data.portfolio.address} target="_blank" rel="noopener">
				{address.replace(/^https?:\/\//, '')}
			</a>.
		</p>

		<section aria-labelledby="switch-heading" class="panel">
			<h2 id="switch-heading">Your portfolio is {enabled ? 'on' : 'off'}</h2>
			<p class="muted">
				{enabled
					? 'Anyone with the address can see it.'
					: "Visitors see “not found”. Only you can see it, while you're signed in."}
			</p>
			{#if switchError}<Notice kind="error"><p>{switchError}</p></Notice>{/if}
			<div class="actions">
				<Button
					variant={enabled ? 'secondary' : 'primary'}
					busy={busy === 'switch'}
					onclick={() => setEnabled(!enabled)}
				>
					{enabled ? 'Turn portfolio off' : 'Turn portfolio on'}
				</Button>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- your public portfolio's address -->
				<a class="button-link" href={data.portfolio.address} target="_blank" rel="noopener">
					View portfolio
				</a>
			</div>
		</section>

		<section aria-labelledby="albums-heading" class="panel">
			<h2 id="albums-heading">Albums</h2>
			<p class="muted">
				Drag to change the order. Private albums ask for their PIN or password when opened.
				Invite-only albums can't go on your portfolio.
			</p>
			<p class="status" role="status">{albumsStatus}</p>
			{#if listedAlbums.length}
				<ul
					class="list"
					aria-label="On your portfolio"
					use:dragHandleZone={{ items: listed, flipDurationMs: 0, delayTouchStart: 200 }}
					onconsider={consider}
					onfinalize={finalize}
				>
					{#each listed as item, i (item.id)}
						{@const a = byId.get(item.id)}
						{#if a}
							<li aria-label={a.title}>
								<span class="handle" use:dragHandle aria-label="Drag to reorder {a.title}">
									<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
										<path
											d="M5 3h2v2H5zm4 0h2v2H9zM5 7h2v2H5zm4 0h2v2H9zm-4 4h2v2H5zm4 0h2v2H9z"
											fill="currentColor"
										/>
									</svg>
								</span>
								<span class="thumb">
									{#if a.cover?.url}<img src={a.cover.url} alt="" />{/if}
								</span>
								<span class="name">
									<strong>{a.title}</strong>
									{#if note(a)}<span class="muted">{note(a)}</span>{/if}
								</span>
								<span class="row-actions">
									<Button
										variant="quiet"
										disabled={i === 0 || dragging}
										onclick={() => move(i, -1)}
									>
										↑<span class="visually-hidden"> Move {a.title} up</span>
									</Button>
									<Button
										variant="quiet"
										disabled={i === listed.length - 1 || dragging}
										onclick={() => move(i, 1)}
									>
										↓<span class="visually-hidden"> Move {a.title} down</span>
									</Button>
									<Button variant="quiet" onclick={() => remove(a.id)}>
										Remove<span class="visually-hidden"> {a.title}</span>
									</Button>
								</span>
							</li>
						{/if}
					{/each}
				</ul>
			{:else}
				<p class="empty">No albums on your portfolio yet. Add some below.</p>
			{/if}

			{#if others.length}
				<h3>Add albums</h3>
				<ul class="list" aria-label="Not on your portfolio">
					{#each others as a (a.id)}
						<li>
							<span class="thumb">
								{#if a.cover?.url}<img src={a.cover.url} alt="" />{/if}
							</span>
							<span class="name">
								<strong>{a.title}</strong>
								{#if a.inviteOnly}
									<span class="muted">Invite-only</span>
								{:else if a.takenDown}
									<span class="muted">Taken down</span>
								{:else if !a.published}
									<span class="muted">Draft</span>
								{/if}
							</span>
							<span class="row-actions">
								{#if !a.inviteOnly && !a.takenDown}
									<Button onclick={() => add(a.id)}>
										Add<span class="visually-hidden"> {a.title}</span>
									</Button>
								{/if}
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<form class="design" onsubmit={save}>
			<section aria-labelledby="look-heading" class="panel">
				<h2 id="look-heading">Look</h2>
				<fieldset class="start">
					<legend>Start from</legend>
					<p class="muted">
						Replaces the colours, fonts and layout. Nothing is saved until you save.
					</p>
					<div class="chips">
						{#each STARTING_POINTS as point (point)}
							<Button onclick={() => startFrom(startingDesign(point))}>
								{STARTING_NAMES[point]}
							</Button>
						{/each}
						{#each data.presets as preset (preset.id)}
							<Button onclick={() => startFrom(preset.design)}>{preset.name}</Button>
						{/each}
					</div>
				</fieldset>
				<ColoursStep bind:design={settings} brandColour={data.brandColour} />
				<FontsStep
					bind:design={settings}
					title={data.studio.name}
					fonts={data.fonts}
					onfontschange={() => invalidateAll()}
				/>
				<Slider label="Title size" min={20} max={80} bind:value={settings.titleSize} />
				<Slider label="Columns" min={1} max={4} unit="" bind:value={settings.columns} />
				<Slider label="Space between albums" min={0} max={48} bind:value={settings.gap} />
				<Slider label="Rounded corners" min={0} max={24} bind:value={settings.radius} />
				<Choice
					legend="Cover shape"
					options={[
						{ value: 'landscape', label: 'Landscape' },
						{ value: 'square', label: 'Square' },
						{ value: 'portrait', label: 'Portrait' }
					]}
					bind:value={settings.coverShape}
				/>
				<Choice
					legend="Line up"
					options={[
						{ value: 'left', label: 'Left' },
						{ value: 'center', label: 'Centre' },
						{ value: 'right', label: 'Right' }
					]}
					bind:value={settings.align}
				/>
			</section>

			<section aria-labelledby="about-heading" class="panel">
				<h2 id="about-heading">About you</h2>
				<div class="field">
					<label for="intro">Introduction</label>
					<p class="muted hint" id="intro-hint">
						Shown under your name. Leave a blank line between paragraphs.
					</p>
					<textarea
						id="intro"
						bind:value={settings.intro}
						rows="5"
						maxlength={INTRO_MAX}
						aria-describedby="intro-hint{errors.intro ? ' intro-error' : ''}"
						aria-invalid={errors.intro ? true : undefined}></textarea>
					{#if errors.intro}<p class="error" id="intro-error">{errors.intro}</p>{/if}
				</div>
				<Field
					label="Email"
					hint="Optional"
					type="email"
					autocomplete="email"
					bind:value={settings.contact.email}
					error={errors['contact.email']}
				/>
				<Field
					label="Phone"
					hint="Optional"
					type="tel"
					autocomplete="tel"
					bind:value={settings.contact.phone}
					error={errors['contact.phone']}
				/>
				<Field
					label="Website"
					hint="Optional. Starting https://"
					type="url"
					placeholder="https://"
					bind:value={settings.contact.website}
					error={errors['contact.website']}
				/>
				<Field
					label="Instagram"
					hint="Optional. Your name, without the @"
					autocomplete="off"
					bind:value={settings.contact.instagram}
					error={errors['contact.instagram']}
				/>
				<Field
					label="Facebook"
					hint="Optional. Your page name, from its address"
					autocomplete="off"
					bind:value={settings.contact.facebook}
					error={errors['contact.facebook']}
				/>
			</section>

			<section aria-labelledby="options-heading" class="panel">
				<h2 id="options-heading">Options</h2>
				<label class="check">
					<input type="checkbox" bind:checked={settings.showCategories} />
					<span>
						Show categories as filter buttons
						<span class="muted">Only categories with albums on your portfolio show.</span>
					</span>
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={settings.indexable} />
					<span>
						Let search engines find my portfolio
						<span class="muted">Your galleries are never shown to search engines.</span>
					</span>
				</label>
			</section>

			<div class="save-bar">
				{#if errors.form}<Notice kind="error"><p>{errors.form}</p></Notice>{/if}
				{#if Object.keys(errors).some((k) => k !== 'form')}
					<Notice kind="error"><p>Some details need changing. They're marked above.</p></Notice>
				{/if}
				<Button type="submit" variant="primary" busy={busy === 'save'} disabled={!dirty}>
					Save changes
				</Button>
				<p class="muted" role="status">{dirty ? 'Unsaved changes' : notice}</p>
			</div>
		</form>
	</div>

	<aside class="preview" aria-label="Preview">
		<p class="preview-label">Preview</p>
		<div class="frame">
			<PortfolioView
				framed
				studio={data.studio}
				{settings}
				fonts={uploads}
				albums={previewAlbums}
				categories={previewCategories}
				selectedId={previewCategory}
				onfilter={(id: string | null) => (previewCategory = id)}
			/>
		</div>
	</aside>
</div>

<style>
	.page {
		display: grid;
		gap: 32px;
		align-items: start;
	}
	@media (min-width: 1100px) {
		.page {
			grid-template-columns: minmax(0, 520px) minmax(0, 1fr);
		}
		.preview {
			position: sticky;
			top: 24px;
		}
	}
	h1 {
		margin: 0 0 8px;
	}
	h2 {
		margin: 0 0 8px;
		font-size: 20px;
	}
	h3 {
		margin: 24px 0 8px;
		font-size: 16px;
	}
	.panel,
	.design {
		display: grid;
		gap: 16px;
	}
	.panel {
		margin-top: 24px;
		padding: 24px;
		border: 1px solid var(--line);
		border-radius: 16px;
	}
	.panel > :global(p),
	.panel p {
		margin: 0;
	}
	.actions,
	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.button-link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		color: inherit;
	}
	.list {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.list li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		padding: 8px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
	}
	.handle {
		display: grid;
		place-items: center;
		width: 32px;
		height: 44px;
		border-radius: 8px;
		color: var(--muted);
		cursor: grab;
	}
	.handle:focus-visible {
		outline: 3px solid var(--fg);
		outline-offset: 2px;
	}
	.thumb {
		flex: none;
		width: 56px;
		height: 40px;
		overflow: hidden;
		border-radius: 6px;
		background: var(--soft);
	}
	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.name {
		display: grid;
		flex: 1 1 140px;
		min-width: 0;
	}
	.name strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.name .muted {
		font-size: 14px;
	}
	.row-actions {
		display: flex;
		flex: none;
		margin-left: auto;
	}
	.status {
		min-height: 1.5em;
		color: var(--muted);
		font-size: 14px;
	}
	.empty {
		color: var(--muted);
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 4px;
		padding: 0;
		font-weight: 600;
	}
	.start .muted {
		margin-bottom: 8px;
	}
	.field {
		display: grid;
		gap: 6px;
	}
	.field label {
		font-weight: 600;
	}
	.hint {
		font-size: 14px;
	}
	textarea {
		box-sizing: border-box;
		width: 100%;
		padding: 12px 14px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		line-height: 1.5;
	}
	.error {
		margin: 0;
		color: var(--danger, #b3261e);
		font-size: 14px;
	}
	.check {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		min-height: 44px;
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--fg);
	}
	.check > span {
		display: grid;
		gap: 2px;
	}
	.check .muted {
		font-size: 14px;
	}
	.save-bar {
		position: sticky;
		bottom: 0;
		z-index: 1;
		display: grid;
		gap: 8px;
		justify-items: start;
		margin-top: 24px;
		padding: 16px 0;
		background: var(--bg);
		border-top: 1px solid var(--line);
	}
	.save-bar p {
		margin: 0;
	}
	.preview-label {
		margin: 0 0 8px;
		color: var(--muted);
		font-size: 14px;
	}
	.frame {
		max-height: calc(100vh - 80px);
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: 16px;
	}
	.frame :global(.portfolio) {
		min-height: 480px;
		padding: 32px 24px;
	}
</style>
