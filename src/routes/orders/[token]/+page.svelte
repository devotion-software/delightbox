<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { formatBytes } from '#lib/format.ts';
	import { rememberOrder } from '#lib/gallery/orders.ts';
	import { formatPrice } from '#lib/prices.ts';
	import { sizeText } from '#lib/price-list.ts';
	import { addressLines } from '#lib/orders.ts';
	import CropThumb from '#lib/components/CropThumb.svelte';
	import { textOn } from '#lib/design/colour.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const o = $derived(data.order);
	const brand = $derived(o.studio.brand.colour ?? '#161616');
	const paid = $derived(['paid', 'in_progress', 'sent'].includes(o.status));
	const hasDownloads = $derived(o.items.length > 0);
	const hasPrints = $derived(o.prints.length > 0);

	// Remembered in this browser, so the gallery can show what was bought.
	$effect(() => {
		const key = o.galleryPath?.slice(-8);
		if (key) rememberOrder(key, { token: data.token, number: o.number });
	});

	// Back from Stripe before its confirmation: look again for a short while.
	let tries = 0;
	$effect(() => {
		if (o.status !== 'checkout') return;
		const timer = setInterval(() => {
			if (++tries > 10) clearInterval(timer);
			else void invalidateAll();
		}, 3000);
		return () => clearInterval(timer);
	});

	const STATUS: Record<string, string> = {
		checkout: 'Confirming your payment…',
		awaiting_payment: 'Awaiting payment',
		paid: 'Paid',
		in_progress: 'Paid',
		sent: 'Paid',
		refunded: 'Refunded',
		cancelled: 'Cancelled'
	};
	// Orders with prints (step 34) say how the posting is going.
	const PRINT_STATUS: Record<string, string> = {
		in_progress: 'Being prepared',
		sent: 'Posted'
	};
	const dayOf = (d: Date | string) =>
		new Date(d).toLocaleDateString('en-GB', {
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			timeZone: 'Europe/London'
		});
	const placed = $derived(
		new Date(o.placedAt).toLocaleDateString('en-GB', {
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			timeZone: 'Europe/London'
		})
	);
</script>

<svelte:head>
	<title>Order #{o.number} · {o.studio.name}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main style:--brand={brand} style:--on-brand={textOn(brand)}>
	{#if o.studio.brand.logo}
		<p class="studio logo">
			<img
				src={o.studio.brand.logo.url}
				width={o.studio.brand.logo.width}
				height={o.studio.brand.logo.height}
				alt={o.studio.name}
			/>
		</p>
	{:else}
		<p class="studio">{o.studio.name}</p>
	{/if}

	<h1>Order #{o.number}</h1>
	<p class="meta">{o.album} · {placed}</p>
	<p class="status" role="status">
		<span class="badge" class:paid>
			{hasPrints ? (PRINT_STATUS[o.status] ?? STATUS[o.status]) : STATUS[o.status]}
		</span>
	</p>

	{#if data.backFromStripe && paid}
		<p>Thank you. Your payment went through. We've emailed this page's link to {o.buyer.email}.</p>
	{/if}

	{#if o.status === 'awaiting_payment'}
		<section aria-labelledby="pay-heading">
			<h2 id="pay-heading">How to pay {o.studio.name}</h2>
			{#if o.paymentInstructions}
				<p class="instructions">{o.paymentInstructions}</p>
			{:else}
				<p>{o.studio.name} will be in touch about payment.</p>
			{/if}
			<p class="muted">
				Please include your order number, #{o.number}.
				{#if hasDownloads}
					Your downloads unlock here once {o.studio.name} marks the order paid.
				{:else}
					{o.studio.name} will post your prints once they have your payment.
				{/if}
			</p>
		</section>
	{/if}

	{#if o.downloads}
		<section aria-labelledby="downloads-heading">
			<h2 id="downloads-heading">Your photos</h2>
			{#if !o.downloads.available}
				<p>
					These photos are no longer available to download. Please contact {o.studio.name}.
				</p>
			{:else}
				{#if o.downloads.zipHref}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an API address built by the server -->
					<a class="button" href={o.downloads.zipHref} download>
						Download all ({o.downloads.photos.length})
					</a>
				{/if}
				<ul class="files">
					{#each o.downloads.photos as p (p.id)}
						<li>
							<span class="name">{p.filename}</span>
							<span class="muted">{formatBytes(p.bytes)}</span>
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an API address built by the server -->
							<a href={p.href} download={p.filename}>
								Download<span class="visually-hidden"> {p.filename}</span>
							</a>
						</li>
					{/each}
				</ul>
				<p class="muted">Full-size files, without watermarks.</p>
			{/if}
		</section>
	{/if}

	{#if hasPrints}
		<section aria-labelledby="prints-heading">
			<h2 id="prints-heading">Your prints</h2>
			<ul class="prints">
				{#each o.prints as p (p.id)}
					<li>
						{#if p.photo}
							<CropThumb
								src={p.photo.thumbUrl}
								width={p.photo.width}
								height={p.photo.height}
								crop={p.crop}
							/>
						{/if}
						<span class="name">
							{p.productName}, {sizeText(p.size)}
							<span class="muted">
								{p.quantity > 1 ? `${p.quantity} × ${formatPrice(p.unitPence)} · ` : ''}{p.filename}
							</span>
						</span>
					</li>
				{/each}
			</ul>
			{#if o.shipping}
				<h3>Posting to</h3>
				<address>
					{#each addressLines(o.shipping) as line, i (i)}{line}<br />{/each}
				</address>
			{/if}
			{#if o.status === 'paid'}
				<p>{o.studio.name} will post your prints.</p>
			{:else if o.status === 'in_progress'}
				<p>{o.studio.name} is preparing your prints.</p>
			{:else if o.status === 'sent'}
				<p>
					{o.studio.name} posted your prints{o.statusChangedAt
						? ` on ${dayOf(o.statusChangedAt)}`
						: ''}.
				</p>
				{#if o.tracking}
					<p class="tracking">
						Tracking:
						{#if o.trackingHref}
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the carrier's https link -->
							<a href={o.trackingHref} target="_blank" rel="noopener noreferrer">{o.tracking}</a>
						{:else}{o.tracking}{/if}
					</p>
				{/if}
			{/if}
		</section>
	{/if}

	<section aria-labelledby="summary-heading">
		<h2 id="summary-heading">Summary</h2>
		<ul class="summary">
			{#each o.items as item, i (i)}
				<li>
					<span>{item.kind === 'album' ? `The whole album: ${o.album}` : item.filename}</span>
					<span>{formatPrice(item.pricePence)}</span>
				</li>
			{/each}
			{#each o.prints as p (p.id)}
				<li>
					<span>{p.quantity} × {p.productName}, {sizeText(p.size)}: {p.filename}</span>
					<span>{formatPrice(p.pricePence)}</span>
				</li>
			{/each}
			{#if hasPrints}
				<li>
					<span>UK postage</span>
					<span>{o.postagePence ? formatPrice(o.postagePence) : 'Free'}</span>
				</li>
			{/if}
			<li class="total"><span>Total</span><span>{formatPrice(o.totalPence)}</span></li>
		</ul>
	</section>

	<p class="muted">
		This page's address is private to you; we emailed it to {o.buyer.email}. Questions? Reply to
		that email to reach {o.studio.name}.
	</p>
	{#if o.galleryPath}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the gallery's address from the server -->
		<p><a class="back" href={o.galleryPath}>Back to the gallery</a></p>
	{/if}
</main>

<style>
	:global(body) {
		margin: 0;
	}
	main {
		box-sizing: border-box;
		max-width: 560px;
		margin: 0 auto;
		padding: 48px 20px 64px;
		color: #161616;
		font-family:
			system-ui,
			-apple-system,
			'Segoe UI',
			sans-serif;
		line-height: 1.5;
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
		margin: 0;
		font-size: 28px;
		font-weight: 600;
	}
	h2 {
		margin: 32px 0 12px;
		font-size: 18px;
	}
	.meta,
	.muted {
		color: #5c5c5c;
	}
	.meta {
		margin: 4px 0 12px;
	}
	.badge {
		display: inline-block;
		padding: 4px 12px;
		border-radius: 999px;
		background: #f3f3f1;
		font-weight: 600;
	}
	.badge.paid {
		background: #eef4ee;
	}
	.instructions {
		padding: 16px;
		border: 1px solid #e4e4e2;
		border-radius: 12px;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.button {
		display: inline-flex;
		align-items: center;
		min-height: 48px;
		padding: 0 24px;
		border-radius: 999px;
		background: var(--brand);
		color: var(--on-brand);
		font-weight: 600;
		text-decoration: none;
	}
	ul {
		margin: 16px 0;
		padding: 0;
		list-style: none;
	}
	.files li,
	.prints li,
	.summary li {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		align-items: center;
		min-height: 48px;
		border-bottom: 1px solid #e4e4e2;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.files a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: inherit;
	}
	.prints li {
		flex-wrap: nowrap;
		padding: 8px 0;
	}
	.prints .name .muted {
		display: block;
		font-size: 14px;
	}
	h3 {
		margin: 20px 0 4px;
		font-size: 15px;
	}
	.tracking {
		overflow-wrap: anywhere;
	}
	.tracking a {
		color: inherit;
	}
	address {
		font-style: normal;
		overflow-wrap: anywhere;
	}
	.summary li {
		justify-content: space-between;
	}
	.summary li span:first-child {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.summary .total {
		border-bottom: 0;
		font-weight: 600;
	}
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: inherit;
	}
	a:focus-visible {
		outline: 3px solid #2f5bd3;
		outline-offset: 2px;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
