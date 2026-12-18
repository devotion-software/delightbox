<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resizeLogo } from '#lib/branding/resize-logo.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import EmailPreview from '#lib/components/admin/EmailPreview.svelte';
	import Watermarks from '#lib/components/admin/Watermarks.svelte';
	import { ApiError, request } from '#lib/editor/request.ts';
	import type { PageProps } from './$types';

	// Branding (step 14): what clients see on galleries, locked pages and emails. Every change
	// goes through the same API native apps use.

	let { data }: PageProps = $props();
	type Branding = typeof data.branding;

	// svelte-ignore state_referenced_locally
	let branding = $state<Branding>(data.branding);
	// svelte-ignore state_referenced_locally
	let name = $state(data.branding.businessName);
	// svelte-ignore state_referenced_locally
	let slug = $state(data.branding.slug);
	// svelte-ignore state_referenced_locally
	let colour = $state(data.branding.brandColour ?? '');
	// svelte-ignore state_referenced_locally
	let subject = $state(data.wording.subject);
	// svelte-ignore state_referenced_locally
	let message = $state(data.wording.message);
	// svelte-ignore state_referenced_locally
	let customWording = $state(data.wording.custom);

	let studioErrors = $state<Record<string, string>>({});
	let studioNotice = $state('');
	let logoError = $state('');
	let logoNotice = $state('');
	let iconError = $state('');
	let iconNotice = $state('');
	let wordingErrors = $state<Record<string, string>>({});
	let wordingNotice = $state('');
	let busy = $state('');

	const validColour = $derived(/^#[0-9a-f]{6}$/i.test(colour));
	const base = $derived(branding.galleryBase.slice(0, -branding.slug.length - 1));

	function errorsFrom(e: unknown, fallback: string): Record<string, string> {
		if (e instanceof ApiError && e.issues.length)
			return Object.fromEntries(e.issues.map((i) => [i.path[0] ?? 'form', i.message]));
		if (e instanceof ApiError && e.code === 'slug_taken') return { slug: e.message };
		return { form: e instanceof Error ? e.message : fallback };
	}

	async function saveStudio(event: SubmitEvent) {
		event.preventDefault();
		studioErrors = {};
		studioNotice = '';
		if (colour && !validColour) {
			studioErrors = { brandColour: 'Use a 6-digit hex colour like #1a1a1a' };
			return;
		}
		busy = 'studio';
		try {
			const res = await request<{ branding: Branding }>('PATCH', '/me/branding', {
				businessName: name,
				slug,
				brandColour: colour ? colour : null
			});
			branding = res.branding;
			slug = res.branding.slug;
			colour = res.branding.brandColour ?? '';
			studioNotice = 'Saved.';
			await invalidateAll();
		} catch (e) {
			studioErrors = errorsFrom(e, 'Not saved.');
		} finally {
			busy = '';
		}
	}

	async function uploadLogo(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		logoError = '';
		logoNotice = '';
		busy = 'logo';
		try {
			const blob = await resizeLogo(file);
			const res = await fetch('/api/v1/me/logo', {
				method: 'PUT',
				headers: { 'content-type': blob.type },
				body: blob
			});
			const body = (await res.json()) as { branding?: Branding; message?: string };
			if (!res.ok || !body.branding) throw new Error(body.message ?? 'The logo was not saved.');
			branding = body.branding;
			logoNotice = 'Logo saved.';
		} catch (e) {
			logoError = e instanceof Error ? e.message : 'The logo was not saved.';
		} finally {
			busy = '';
			input.value = '';
		}
	}

	async function removeLogo() {
		busy = 'logo';
		logoError = '';
		try {
			await request('DELETE', '/me/logo');
			branding = { ...branding, logo: null };
			logoNotice = 'Logo removed. Your business name shows instead.';
		} catch (e) {
			logoError = e instanceof Error ? e.message : 'Not removed.';
		} finally {
			busy = '';
		}
	}

	async function uploadIcon(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		iconError = '';
		iconNotice = '';
		busy = 'icon';
		try {
			// Large photos are made smaller first (to fit 800 × 400): the server makes the icon.
			const blob = await resizeLogo(file);
			const res = await fetch('/api/v1/me/icon', {
				method: 'PUT',
				headers: { 'content-type': blob.type },
				body: blob
			});
			const body = (await res.json()) as { branding?: Branding; message?: string };
			if (!res.ok || !body.branding) throw new Error(body.message ?? 'The icon was not saved.');
			branding = body.branding;
			iconNotice = 'Icon saved.';
		} catch (e) {
			iconError = e instanceof Error ? e.message : 'The icon was not saved.';
		} finally {
			busy = '';
			input.value = '';
		}
	}

	async function removeIcon() {
		busy = 'icon';
		iconError = '';
		try {
			await request('DELETE', '/me/icon');
			branding = { ...branding, icon: null };
			iconNotice = 'Icon removed. Your galleries show the Delightbox icon.';
		} catch (e) {
			iconError = e instanceof Error ? e.message : 'Not removed.';
		} finally {
			busy = '';
		}
	}

	type Wording = { subject: string; message: string; custom: boolean };
	async function saveWording(event: SubmitEvent) {
		event.preventDefault();
		wordingErrors = {};
		wordingNotice = '';
		busy = 'wording';
		try {
			const res = await request<{ wording: Wording }>('PUT', '/me/email-wording', {
				subject,
				message
			});
			customWording = res.wording.custom;
			wordingNotice = 'Saved.';
		} catch (e) {
			wordingErrors = errorsFrom(e, 'Not saved.');
		} finally {
			busy = '';
		}
	}

	async function resetWording() {
		busy = 'wording';
		try {
			const res = await request<{ wording: Wording }>('DELETE', '/me/email-wording');
			subject = res.wording.subject;
			message = res.wording.message;
			customWording = false;
			wordingNotice = 'Back to the default wording.';
		} finally {
			busy = '';
		}
	}
</script>

<svelte:head><title>Branding · {branding.businessName}</title></svelte:head>

<div class="page">
	<h1>Branding</h1>
	<p class="muted">How your galleries and emails look to clients.</p>

	<section aria-labelledby="studio-heading">
		<h2 id="studio-heading">Studio</h2>
		<form class="stack" onsubmit={saveStudio} novalidate>
			{#if studioErrors.form}<Notice kind="error"><p>{studioErrors.form}</p></Notice>{/if}
			<Field
				label="Business name"
				hint="Shown on galleries and emails when there is no logo, and as the logo's text."
				bind:value={name}
				maxlength={120}
				required
				error={studioErrors.businessName}
			/>
			<Field
				label="Gallery address"
				hint="{base}{slug || '…'}/album-name. Old links keep working if you change it."
				bind:value={slug}
				maxlength={50}
				autocomplete="off"
				spellcheck={false}
				error={studioErrors.slug}
			/>
			<div class="colour">
				<Field
					label="Brand colour"
					hint="Buttons on locked pages and emails. Leave blank for black."
					bind:value={colour}
					placeholder="#1a1a1a"
					maxlength={7}
					autocomplete="off"
					error={studioErrors.brandColour}
				/>
				<input
					type="color"
					aria-label="Pick the brand colour"
					value={validColour ? colour : '#161616'}
					oninput={(e) => (colour = e.currentTarget.value)}
				/>
			</div>
			<div class="actions">
				<Button type="submit" variant="primary" busy={busy === 'studio'}>Save</Button>
				<p role="status" class="muted">{studioNotice}</p>
			</div>
		</form>
	</section>

	<section aria-labelledby="logo-heading">
		<h2 id="logo-heading">Logo</h2>
		<p class="muted">
			SVG, PNG, JPEG or WebP. A logo on a transparent background works on light and dark galleries.
			It replaces your business name at the top of galleries and emails.
		</p>
		{#if logoError}<Notice kind="error"><p>{logoError}</p></Notice>{/if}
		{#if branding.logo}
			<div class="swatches">
				<div class="swatch light">
					<img src={branding.logo.url} alt="Your logo on white" />
				</div>
				<div class="swatch dark">
					<img src={branding.logo.url} alt="Your logo on black" />
				</div>
			</div>
		{/if}
		<div class="actions">
			<label class="file">
				<input
					type="file"
					accept="image/svg+xml,.svg,image/png,image/jpeg,image/webp"
					onchange={uploadLogo}
					disabled={busy === 'logo'}
				/>
				<span>{branding.logo ? 'Replace logo' : 'Upload logo'}</span>
			</label>
			{#if branding.logo}
				<Button variant="quiet" busy={busy === 'logo'} onclick={removeLogo}>Remove logo</Button>
			{/if}
			<p role="status" class="muted">{logoNotice}</p>
		</div>
	</section>

	<section aria-labelledby="icon-heading">
		<h2 id="icon-heading">Browser icon</h2>
		<p class="muted">
			The small picture in the browser tab when clients open your galleries, and on their home
			screen if they save one. A square image works best: SVG, PNG, JPEG or WebP. Without one,
			galleries show the Delightbox icon.
		</p>
		{#if iconError}<Notice kind="error"><p>{iconError}</p></Notice>{/if}
		{#if branding.icon}
			<div class="icon-preview">
				<img src={branding.icon} alt="Your browser icon" width="64" height="64" />
				<img src={branding.icon} alt="" width="16" height="16" />
			</div>
		{/if}
		<div class="actions">
			<label class="file">
				<input
					type="file"
					accept="image/svg+xml,.svg,image/png,image/jpeg,image/webp"
					onchange={uploadIcon}
					disabled={busy === 'icon'}
				/>
				<span>{branding.icon ? 'Replace icon' : 'Upload icon'}</span>
			</label>
			{#if branding.icon}
				<Button variant="quiet" busy={busy === 'icon'} onclick={removeIcon}>Remove icon</Button>
			{/if}
			<p role="status" class="muted">{iconNotice}</p>
		</div>
	</section>

	<section aria-labelledby="wording-heading">
		<h2 id="wording-heading">Gallery email</h2>
		<p class="muted">
			The wording when you email a gallery's link. You can change it each time you send.
			<code>{'{album}'}</code>, <code>{'{studio}'}</code> and <code>{'{date}'}</code> are filled in.
		</p>
		<div class="wording">
			<form class="stack" onsubmit={saveWording} novalidate>
				{#if wordingErrors.form}<Notice kind="error"><p>{wordingErrors.form}</p></Notice>{/if}
				<Field label="Subject" bind:value={subject} maxlength={200} error={wordingErrors.subject} />
				<div class="field">
					<label for="message">Message</label>
					<textarea
						id="message"
						bind:value={message}
						rows="8"
						maxlength="5000"
						aria-invalid={wordingErrors.message ? true : undefined}
						aria-describedby={wordingErrors.message ? 'message-error' : undefined}></textarea>
					{#if wordingErrors.message}
						<p class="error" id="message-error">{wordingErrors.message}</p>
					{/if}
				</div>
				<div class="actions">
					<Button type="submit" variant="primary" busy={busy === 'wording'}>Save wording</Button>
					{#if customWording}
						<Button variant="quiet" onclick={resetWording}>Use the default</Button>
					{/if}
					<p role="status" class="muted">{wordingNotice}</p>
				</div>
			</form>
			<EmailPreview
				brand={{
					name: branding.businessName,
					logo: branding.logo,
					colour: validColour ? colour : null
				}}
				{subject}
				{message}
				values={{ album: 'Amelia & Tom', studio: branding.businessName, date: '14 June 2026' }}
				note={null}
			/>
		</div>
	</section>

	<Watermarks watermarks={data.watermarks} fonts={data.fonts} hasLogo={branding.logo !== null} />
</div>

<style>
	.icon-preview {
		display: flex;
		align-items: end;
		gap: 16px;
		margin-bottom: 12px;
	}
	.icon-preview img {
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--soft);
	}
	.icon-preview img + img {
		border-radius: 3px;
	}
	.page {
		max-width: 960px;
	}
	section {
		margin-top: 40px;
		display: grid;
		gap: 16px;
	}
	section > :global(*) {
		margin: 0;
	}
	h1,
	h2 {
		margin: 0;
	}
	.muted {
		margin: 0;
		color: var(--muted);
	}
	.stack {
		display: grid;
		gap: 20px;
		max-width: 560px;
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
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.swatches {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}
	.swatch {
		display: grid;
		place-items: center;
		width: 240px;
		height: 120px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.swatch img {
		max-width: 200px;
		max-height: 64px;
	}
	.light {
		background: #ffffff;
	}
	.dark {
		background: #121212;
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
		outline: 3px solid var(--focus, #2f5bd3);
		outline-offset: 2px;
	}
	.wording {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 32px;
		align-items: start;
	}
	@media (max-width: 800px) {
		.wording {
			grid-template-columns: 1fr;
		}
	}
	.field {
		display: grid;
		gap: 6px;
	}
	.field label {
		font-weight: 600;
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
	code {
		font-size: 0.9em;
	}
</style>
