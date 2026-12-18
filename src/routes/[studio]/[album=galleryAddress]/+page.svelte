<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import GalleryView from '#lib/components/gallery/GalleryView.svelte';
	import { Basket } from '#lib/gallery/basket.svelte.ts';
	import { Favourites } from '#lib/gallery/favourites.svelte.ts';
	import { Purchases } from '#lib/gallery/purchases.svelte.ts';
	import { GalleryPhotos } from '#lib/gallery/photos.svelte.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// The page's data only changes on navigation, which remounts this component. Unlocking
	// posts a plain form, so the unlocked gallery arrives as a new page load.
	// svelte-ignore state_referenced_locally
	const gallery = data.gallery;
	// svelte-ignore state_referenced_locally
	const store = data.photos && gallery ? new GalleryPhotos(gallery.key, data.photos) : null;

	// svelte-ignore state_referenced_locally
	const favourites =
		data.favourites && gallery ? new Favourites(gallery.key, data.favourites) : null;

	// The server checks again on every download; this only decides whether to show the button.
	const downloadHref =
		gallery?.options.downloads === 'free'
			? (photo: { id: string }) =>
					resolve('/api/v1/galleries/[key]/photos/[photoId]/download', {
						key: gallery.key,
						photoId: photo.id
					})
			: null;

	const zipHref =
		gallery?.options.downloads === 'free'
			? ({ folderId, favourites }: { folderId?: string; favourites?: boolean }) => {
					const base = resolve('/api/v1/galleries/[key]/zip', { key: gallery.key });
					if (folderId) return `${base}?folder=${folderId}`;
					return favourites ? `${base}?favourites` : base;
				}
			: null;

	// Anyone with the address may report the gallery, locked or not (step 24).
	const reportHref = resolve('/report/[key]', { key: page.params.album!.slice(-8) });

	// Paid downloads (step 27) and prints (step 32): the basket is kept in this browser, read
	// once mounted.
	const selling = !!(gallery?.sale || gallery?.prints);
	const basket =
		gallery && selling
			? new Basket(gallery.key, gallery.sale, { printPrices: gallery.prints })
			: null;
	$effect(() => basket?.load());
	// What this browser bought here (step 28), read from its remembered order links.
	const purchases = gallery && selling ? new Purchases(gallery.key) : null;
	$effect(() => void purchases?.load());

	$effect(() => store?.start());

	// Photo area width before measuring: a phone, or a computer with or without a side column.
	const initialWidth = $derived(data.phone ? 366 : gallery?.design.menu === 'side' ? 900 : 1232);

	const sent = $derived(form && 'sent' in form ? form.sent : null);
	const error = $derived(form && 'error' in form ? form.error : null);
</script>

<svelte:head>
	<title>{gallery ? `${gallery.title} · ${gallery.studio.name}` : `Gallery · ${data.studio}`}</title
	>
	<meta name="robots" content="noindex" />
	{#if data.galleryIcon}
		<link rel="icon" href={data.galleryIcon} type="image/png" />
		<link rel="apple-touch-icon" href={data.galleryIcon} />
	{/if}
</svelte:head>

{#if data.locked}
	<main
		class="locked"
		style:--brand={data.brand?.colour ?? '#161616'}
		style:--on-brand={data.brand?.onColour ?? '#ffffff'}
	>
		{#if data.brand?.logo}
			<p class="studio logo">
				<img
					src={data.brand.logo.url}
					width={data.brand.logo.width}
					height={data.brand.logo.height}
					alt={data.studio}
				/>
			</p>
		{:else}
			<p class="studio">{data.studio}</p>
		{/if}
		{#if data.locked === 'pin'}
			<h1>Enter the PIN</h1>
			<p class="muted">Your photographer gave you a 6-digit PIN with this link.</p>
			<form method="POST" action="?/unlock">
				<label for="pin">PIN</label>
				<input
					id="pin"
					name="pin"
					inputmode="numeric"
					autocomplete="off"
					maxlength="9"
					required
					aria-invalid={error ? 'true' : undefined}
					aria-describedby={error ? 'unlock-error' : undefined}
				/>
				{#if error}<p id="unlock-error" class="error" role="alert">{error}</p>{/if}
				<button type="submit">Open gallery</button>
			</form>
		{:else if data.locked === 'password'}
			<h1>Enter the password</h1>
			<p class="muted">Your photographer gave you a password with this link.</p>
			<form method="POST" action="?/unlock">
				<label for="password">Password</label>
				<input
					id="password"
					name="password"
					type="password"
					autocomplete="current-password"
					maxlength="200"
					required
					aria-invalid={error ? 'true' : undefined}
					aria-describedby={error ? 'unlock-error' : undefined}
				/>
				{#if error}<p id="unlock-error" class="error" role="alert">{error}</p>{/if}
				<button type="submit">Open gallery</button>
			</form>
		{:else if data.locked === 'invite_emails' && sent}
			<h1>Check your email</h1>
			<p class="muted">
				If <strong>{sent}</strong> is on the guest list, a 6-digit code is on its way. It works for 10
				minutes.
			</p>
			<form method="POST" action="?/verifyCode">
				<input type="hidden" name="email" value={sent} />
				<label for="code">Code</label>
				<input
					id="code"
					name="code"
					inputmode="numeric"
					autocomplete="one-time-code"
					maxlength="9"
					required
					aria-invalid={error ? 'true' : undefined}
					aria-describedby={error ? 'unlock-error' : undefined}
				/>
				{#if error}<p id="unlock-error" class="error" role="alert">{error}</p>{/if}
				<button type="submit">Open gallery</button>
			</form>
			<form method="POST" action="?/sendCode" class="again">
				<input type="hidden" name="email" value={sent} />
				<button type="submit" class="link">Send a new code</button>
			</form>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- this same page, without the form -->
			<p class="again"><a href="?">Use a different email</a></p>
		{:else if data.locked === 'invite_emails'}
			<h1>This gallery is for invited guests</h1>
			<p class="muted">Enter the email address your photographer invited, and we'll send a code.</p>
			<form method="POST" action="?/sendCode">
				<label for="email">Email</label>
				<input
					id="email"
					name="email"
					type="email"
					autocomplete="email"
					maxlength="254"
					required
					value={form && 'email' in form ? form.email : ''}
					aria-invalid={error ? 'true' : undefined}
					aria-describedby={error ? 'unlock-error' : undefined}
				/>
				{#if error}<p id="unlock-error" class="error" role="alert">{error}</p>{/if}
				<button type="submit">Email me a code</button>
			</form>
		{:else}
			<h1>This gallery opens from a private link</h1>
			<p class="muted">
				Please use the invite link your photographer sent you. If it no longer works, ask them for a
				new one.
			</p>
		{/if}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built with resolve() above -->
		<p class="report"><a href={reportHref}>Report this gallery</a></p>
	</main>
{:else if gallery && store}
	<GalleryView
		design={gallery.design}
		{gallery}
		photos={store.photos}
		{initialWidth}
		onimageerror={() => store.imageFailed()}
		{favourites}
		{downloadHref}
		{zipHref}
		{reportHref}
		sale={gallery.sale}
		prints={gallery.prints}
		{basket}
		{purchases}
		galleryKey={gallery.key}
	/>
{/if}

<style>
	:global(body) {
		margin: 0;
	}
	.locked {
		box-sizing: border-box;
		max-width: 420px;
		min-height: 100vh;
		margin: 0 auto;
		padding: 15vh 20px 48px;
		color: #161616;
		font-family:
			system-ui,
			-apple-system,
			'Segoe UI',
			sans-serif;
	}
	.studio {
		margin: 0 0 32px;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.16em;
		text-transform: uppercase;
	}
	.logo {
		line-height: 0;
	}
	.logo img {
		width: auto;
		max-width: 200px;
		height: auto;
		max-height: 64px;
	}
	h1 {
		margin: 0 0 8px;
		font-size: 26px;
		font-weight: 600;
		line-height: 1.25;
	}
	.muted {
		margin: 0 0 28px;
		color: #5c5c5c;
		line-height: 1.5;
	}
	form {
		display: grid;
		gap: 8px;
	}
	label {
		font-weight: 600;
		font-size: 15px;
	}
	input {
		box-sizing: border-box;
		width: 100%;
		min-height: 48px;
		padding: 0 14px;
		border: 1px solid #8a8a8a;
		border-radius: 10px;
		font: inherit;
		font-size: 17px;
	}
	input:focus-visible,
	button:focus-visible,
	a:focus-visible {
		outline: 3px solid #2f5bd3;
		outline-offset: 2px;
	}
	input[aria-invalid='true'] {
		border-color: #b3261e;
	}
	.error {
		margin: 0;
		color: #b3261e;
	}
	button[type='submit']:not(.link) {
		min-height: 48px;
		margin-top: 12px;
		border: 0;
		border-radius: 999px;
		background: var(--brand);
		color: var(--on-brand);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.again {
		margin: 16px 0 0;
	}
	.link {
		justify-self: start;
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}
	a {
		color: inherit;
	}
	.locked .report {
		margin-top: 32px;
		font-size: 14px;
	}
	.locked .report a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: inherit;
	}
</style>
