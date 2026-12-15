<script lang="ts" module>
	export const POSITIONS = [
		['top-left', 'Top left'],
		['top', 'Top'],
		['top-right', 'Top right'],
		['left', 'Left'],
		['centre', 'Centre'],
		['right', 'Right'],
		['bottom-left', 'Bottom left'],
		['bottom', 'Bottom'],
		['bottom-right', 'Bottom right'],
		['tiled', 'Tiled across the photo']
	] as const;

	export type Watermark = {
		id: string;
		name: string;
		kind: 'text' | 'logo';
		text: string | null;
		font: string | null;
		colour: string | null;
		position: Position;
		size: number;
		opacity: number;
		albumCount: number;
	};
	export type Position = (typeof POSITIONS)[number][0];
</script>

<script lang="ts">
	import { LIBRARY_FONTS } from '#lib/design/schema.ts';
	import { ApiError, request } from '#lib/editor/request.ts';
	import Button from './Button.svelte';
	import Field from './Field.svelte';
	import Notice from './Notice.svelte';

	// Watermarks (step 19), on the Branding page. A list like presets; each album chooses one
	// or none in the editor. The sample is drawn by the server with the code that makes the
	// real copies, so what you see here is what clients get.

	let {
		watermarks: initial,
		fonts,
		hasLogo
	}: {
		watermarks: Watermark[];
		/** The photographer's uploaded fonts. */
		fonts: { ref: string; name: string }[];
		hasLogo: boolean;
	} = $props();

	// svelte-ignore state_referenced_locally
	let list = $state<Watermark[]>(initial);
	/** The watermark being edited: null for a new one; undefined when the form is closed. */
	let editing = $state<string | null | undefined>(undefined);
	let form = $state(blank());
	let errors = $state<Record<string, string>>({});
	let notice = $state('');
	let busy = $state(false);
	let inUse = $state<{ name: string; albums: { title: string; deleted: boolean }[] } | null>(null);

	function blank() {
		return {
			name: '',
			kind: 'text' as 'text' | 'logo',
			text: '',
			font: 'Playfair Display',
			colour: '#ffffff',
			position: 'bottom-right' as Position,
			size: 25,
			opacity: 60,
			newLogo: false
		};
	}

	function open(w: Watermark | null) {
		errors = {};
		notice = '';
		inUse = null;
		editing = w?.id ?? null;
		form = w
			? {
					name: w.name,
					kind: w.kind,
					text: w.text ?? '',
					font: w.font ?? 'Playfair Display',
					colour: w.colour ?? '#ffffff',
					position: w.position,
					size: w.size,
					opacity: w.opacity,
					newLogo: false
				}
			: blank();
	}

	// The sample: redrawn a moment after the settings stop changing.
	let sampleUrl = $state<string | null>(null);
	let sampleError = $state('');
	let sampleTimer: ReturnType<typeof setTimeout> | undefined;
	let sampleRequest = 0;
	const validColour = $derived(/^#[0-9a-f]{6}$/i.test(form.colour));
	const settings = $derived(
		editing === undefined
			? null
			: form.kind === 'text'
				? {
						kind: 'text' as const,
						text: form.text,
						font: form.font,
						colour: validColour ? form.colour : '#ffffff',
						position: form.position,
						size: form.size,
						opacity: form.opacity
					}
				: {
						kind: 'logo' as const,
						position: form.position,
						size: form.size,
						opacity: form.opacity,
						// The watermark's own logo copy, unless it is about to take the current logo.
						...(editing && !form.newLogo ? { watermarkId: editing } : {})
					}
	);
	$effect(() => {
		const body = settings;
		clearTimeout(sampleTimer);
		if (!body || (body.kind === 'text' && !body.text.trim())) return;
		const n = ++sampleRequest;
		const draw = async () => {
			try {
				const res = await fetch('/api/v1/watermarks/sample', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body)
				});
				if (n !== sampleRequest) return;
				if (!res.ok) {
					const json = (await res.json().catch(() => ({}))) as {
						issues?: { message: string }[];
						message?: string;
					};
					sampleError =
						json.issues?.[0]?.message ?? json.message ?? 'The sample could not be drawn.';
					return;
				}
				const url = URL.createObjectURL(await res.blob());
				if (sampleUrl) URL.revokeObjectURL(sampleUrl);
				sampleUrl = url;
				sampleError = '';
			} catch {
				if (n === sampleRequest) sampleError = 'The sample could not be drawn.';
			}
		};
		sampleTimer = setTimeout(() => void draw(), 350);
		return () => clearTimeout(sampleTimer);
	});

	function errorsFrom(e: unknown): Record<string, string> {
		if (e instanceof ApiError && e.issues.length)
			return Object.fromEntries(e.issues.map((i) => [i.path[0] ?? 'form', i.message]));
		return { form: e instanceof Error ? e.message : 'Not saved.' };
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		errors = {};
		notice = '';
		if (form.kind === 'text' && !validColour) {
			errors = { colour: 'Use a 6-digit hex colour like #ffffff' };
			return;
		}
		const common = {
			name: form.name,
			position: form.position,
			size: form.size,
			opacity: form.opacity
		};
		const textFields = { text: form.text, font: form.font, colour: form.colour };
		busy = true;
		try {
			if (editing) {
				const res = await request<{ watermark: Watermark }>('PATCH', `/watermarks/${editing}`, {
					...common,
					...(form.kind === 'text' ? textFields : form.newLogo ? { newLogo: true } : {})
				});
				list = list.map((w) => (w.id === editing ? res.watermark : w));
				notice = res.watermark.albumCount
					? `Saved. Photos in ${res.watermark.albumCount === 1 ? 'the album' : `${res.watermark.albumCount} albums`} using it are being watermarked again.`
					: 'Saved.';
			} else {
				const res = await request<{ watermark: Watermark }>('POST', '/watermarks', {
					kind: form.kind,
					...common,
					...(form.kind === 'text' ? textFields : {})
				});
				list = [...list, res.watermark];
				notice = `Added ${res.watermark.name}. Choose it for an album in the editor's last step.`;
			}
			editing = undefined;
		} catch (e) {
			errors = errorsFrom(e);
		} finally {
			busy = false;
		}
	}

	async function remove(w: Watermark) {
		notice = '';
		inUse = null;
		try {
			await request('DELETE', `/watermarks/${w.id}`);
			list = list.filter((x) => x.id !== w.id);
			if (editing === w.id) editing = undefined;
			notice = `Deleted ${w.name}.`;
		} catch (e) {
			if (e instanceof ApiError && e.code === 'in_use') {
				const res = await request<{ watermarks: Watermark[] }>('GET', '/watermarks');
				list = res.watermarks;
				inUse = {
					name: w.name,
					albums: (e.body.albums ?? []) as { title: string; deleted: boolean }[]
				};
			} else notice = e instanceof Error ? e.message : 'Not deleted.';
		}
	}

	const describe = (w: Watermark) =>
		`${w.kind === 'logo' ? 'Logo' : `“${w.text}” in ${fontName(w.font)}`}, ${POSITIONS.find((p) => p[0] === w.position)?.[1].toLowerCase()}, ${w.size}% wide, ${w.opacity}% opacity`;
	const fontName = (ref: string | null) => fonts.find((f) => f.ref === ref)?.name ?? ref ?? 'Inter';
</script>

<section aria-labelledby="watermarks-heading">
	<h2 id="watermarks-heading">Watermarks</h2>
	<p class="muted">
		Choose one for an album in the editor. Clients then see only watermarked copies until they can
		download the originals.
	</p>
	{#if inUse}
		<Notice kind="error">
			<p>{inUse.name} is used by these albums. Choose another watermark for them first:</p>
			<ul>
				{#each inUse.albums as a, i (i)}
					<li>{a.title}{a.deleted ? ' (recently deleted)' : ''}</li>
				{/each}
			</ul>
		</Notice>
	{/if}
	{#if list.length}
		<ul class="list">
			{#each list as w (w.id)}
				<li>
					<div>
						<strong>{w.name}</strong>
						<span class="muted">{describe(w)}</span>
						<span class="muted">
							{w.albumCount === 0
								? 'No albums'
								: w.albumCount === 1
									? '1 album'
									: `${w.albumCount} albums`}
						</span>
					</div>
					<div class="actions">
						<Button variant="quiet" onclick={() => open(w)}>
							Edit<span class="sr"> {w.name}</span>
						</Button>
						<Button variant="quiet" onclick={() => remove(w)}>
							Delete<span class="sr"> {w.name}</span>
						</Button>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	<p role="status" class="muted">{notice}</p>

	{#if editing === undefined}
		<div><Button onclick={() => open(null)}>New watermark</Button></div>
	{:else}
		<div class="editor">
			<form
				class="stack"
				onsubmit={save}
				novalidate
				aria-label={editing ? 'Edit watermark' : 'New watermark'}
			>
				{#if errors.form}<Notice kind="error"><p>{errors.form}</p></Notice>{/if}
				<Field
					label="Name"
					bind:value={form.name}
					maxlength={60}
					error={errors.name}
					hint="Only you see this."
				/>
				{#if editing === null}
					<fieldset>
						<legend>Mark</legend>
						<label><input type="radio" bind:group={form.kind} value="text" /> Text</label>
						<label>
							<input type="radio" bind:group={form.kind} value="logo" disabled={!hasLogo} /> Your
							logo
							{#if !hasLogo}<span class="muted">(upload one above first)</span>{/if}
						</label>
					</fieldset>
				{/if}
				{#if form.kind === 'text'}
					<Field label="Watermark text" bind:value={form.text} maxlength={60} error={errors.text} />
					<div class="field">
						<label for="wm-font">Font</label>
						<select id="wm-font" bind:value={form.font}>
							{#each LIBRARY_FONTS as f (f)}<option value={f}>{f}</option>{/each}
							{#each fonts as f (f.ref)}<option value={f.ref}>{f.name} (uploaded)</option>{/each}
						</select>
					</div>
					<div class="colour">
						<Field
							label="Colour"
							bind:value={form.colour}
							maxlength={7}
							code
							error={errors.colour}
						/>
						<input
							type="color"
							aria-label="Pick the colour"
							value={validColour ? form.colour : '#ffffff'}
							oninput={(e) => (form.colour = e.currentTarget.value)}
						/>
					</div>
				{:else if editing}
					<label class="check">
						<input type="checkbox" bind:checked={form.newLogo} disabled={!hasLogo} />
						Use my current logo (this watermark keeps the logo it was made with until you do)
					</label>
				{/if}
				<div class="field">
					<label for="wm-position">Position</label>
					<select id="wm-position" bind:value={form.position}>
						{#each POSITIONS as [value, label] (value)}<option {value}>{label}</option>{/each}
					</select>
				</div>
				<div class="field">
					<label for="wm-size">Size: {form.size}% of the photo's width</label>
					<input id="wm-size" type="range" min="5" max="50" bind:value={form.size} />
				</div>
				<div class="field">
					<label for="wm-opacity">Opacity: {form.opacity}%</label>
					<input
						id="wm-opacity"
						type="range"
						min="10"
						max="100"
						step="5"
						bind:value={form.opacity}
					/>
				</div>
				<div class="actions">
					<Button type="submit" variant="primary" {busy}>
						{editing ? 'Save watermark' : 'Add watermark'}
					</Button>
					<Button variant="quiet" onclick={() => (editing = undefined)}>Cancel</Button>
				</div>
			</form>
			<figure class="sample">
				{#if sampleUrl}
					<img src={sampleUrl} alt="Sample with this watermark" data-testid="watermark-sample" />
				{:else}
					<div class="empty"></div>
				{/if}
				<figcaption class="muted" aria-live="polite">
					{sampleError || 'Sample. Your photos get the same mark at their own size.'}
				</figcaption>
			</figure>
		</div>
	{/if}
</section>

<style>
	section {
		margin-top: 40px;
		display: grid;
		gap: 16px;
	}
	section > :global(*) {
		margin: 0;
	}
	h2 {
		margin: 0;
	}
	.muted {
		margin: 0;
		color: var(--muted);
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
		justify-content: space-between;
		align-items: center;
		gap: 8px 16px;
		padding: 12px 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.list li > div:first-child {
		display: grid;
		gap: 2px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.editor {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 32px;
		align-items: start;
	}
	@media (max-width: 800px) {
		.editor {
			grid-template-columns: 1fr;
		}
	}
	.stack {
		display: grid;
		gap: 20px;
	}
	fieldset {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 24px;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 6px;
		padding: 0;
		font-weight: 600;
	}
	fieldset label,
	.check {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
	}
	.field {
		display: grid;
		gap: 6px;
	}
	.field label {
		font-weight: 600;
	}
	select {
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	input[type='range'] {
		width: 100%;
		min-height: 44px;
		accent-color: var(--fg);
	}
	.colour {
		display: flex;
		align-items: flex-end;
		gap: 8px;
	}
	.colour > :global(.field) {
		flex: 1;
	}
	input[type='color'] {
		flex: none;
		width: 56px;
		height: 48px;
		padding: 4px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
	}
	.sample {
		display: grid;
		gap: 8px;
		margin: 0;
		position: sticky;
		top: 16px;
	}
	.sample img,
	.empty {
		width: 100%;
		aspect-ratio: 3 / 2;
		border-radius: 12px;
		background: var(--line);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
