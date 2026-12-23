<script lang="ts">
	import '#lib/styles/admin.css';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { formatPence } from '#lib/billing.ts';
	import { formatBytes } from '#lib/format.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const onAlbums = $derived(
		page.url.pathname.startsWith('/dashboard') || page.url.pathname.startsWith('/albums')
	);
	const onOrders = $derived(page.url.pathname === '/orders');

	// The faint drawing behind each area (owner's choice; drawings in admin.css).
	const backdrop = $derived.by(() => {
		const path = page.url.pathname;
		if (path.startsWith('/dashboard')) return 'ridges';
		if (path.startsWith('/albums')) return 'film-strip';
		if (path.startsWith('/orders')) return 'camera';
		if (path.startsWith('/account')) return 'iris';
		return undefined;
	});
</script>

<div class="admin" data-theme={data.theme} data-backdrop={backdrop}>
	<header>
		<a class="brand" href={resolve('dashboard')}>{data.businessName}</a>
		<nav aria-label="Main">
			<a href={resolve('dashboard')} aria-current={onAlbums ? 'page' : undefined}>Albums</a>
			{#if data.sellingEnabled}
				<a href={resolve('/(app)/orders')} aria-current={onOrders ? 'page' : undefined}>
					Orders
					{#if data.ordersWaiting}
						<span class="badge">
							{data.ordersWaiting > 99 ? '99+' : data.ordersWaiting}<span class="visually-hidden">
								waiting
							</span>
						</span>
					{/if}
				</a>
			{/if}
		</nav>
		<div class="tools">
			<button class="menu-button" popovertarget="account-menu">Account</button>
			<div id="account-menu" popover class="menu">
				<p class="who">{data.email}</p>
				<dl class="usage">
					<div>
						<dt>This month (estimate)</dt>
						<dd>
							{#await data.usage}…{:then usage}{formatPence(usage.estimatePence)}{:catch}–{/await}
						</dd>
					</div>
					<div>
						<dt>Stored</dt>
						<dd>
							{#await data.usage}…{:then usage}{formatBytes(usage.storedBytes)}{:catch}–{/await}
						</dd>
					</div>
				</dl>
				<a href={resolve('/(app)/account/branding')}>Branding</a>
				<a href={resolve('/(app)/account/portfolio')}>Portfolio</a>
				<a href={resolve('/(app)/account/billing')}>Billing</a>
				<a href={resolve('/(app)/account/selling')}>Selling</a>
				{#if data.sellingEnabled}
					<a href={resolve('/(app)/account/price-list')}>Price list</a>
				{/if}
				<a href={resolve('/(app)/account/uploads')}>Uploads</a>
				<a href={resolve('/(app)/account/appearance')}>Appearance</a>
				<a href={resolve('/(app)/account/export')}>Export</a>
				<a href={resolve('/(app)/account/api-keys')}>API keys</a>
				<a href={resolve('account/security')}>Security</a>
				{#if data.isAdmin}<a href={resolve('/admin')}>Admin</a>{/if}
				<form method="POST" action="/signout">
					<button type="submit">Sign out</button>
				</form>
			</div>
		</div>
	</header>
	<main>
		{#if data.suspended}
			<div class="unpaid" role="status">
				<p>
					<strong>Your account is suspended.</strong> Your galleries are offline and new uploads are paused.
					You can still sign in and see your account.
				</p>
				<p>Reason: {data.suspended.reason}</p>
				<p>If you think this is a mistake, reply to any email from us.</p>
			</div>
		{/if}
		{#if data.unpaidBills && !page.url.pathname.startsWith('/account/billing')}
			<p class="unpaid" role="status">
				{data.unpaidBills === 1 ? 'A payment' : 'Some payments'} didn't go through.
				<a href={resolve('/(app)/account/billing')}>Pay now or update your card</a>
			</p>
		{/if}
		{@render children()}
	</main>
</div>

<style>
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 12px 40px;
		border-bottom: 1px solid var(--line);
	}
	.brand {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-weight: 600;
		text-decoration: none;
	}
	nav {
		display: flex;
		gap: 4px;
	}
	nav a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 18px;
		border-radius: 999px;
		color: var(--muted);
		text-decoration: none;
	}
	nav a[aria-current='page'] {
		background: var(--soft);
		color: var(--fg);
	}
	.tools {
		display: flex;
		gap: 8px;
	}
	.menu-button {
		min-height: 44px;
		padding: 0 18px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: none;
		color: var(--fg);
		font: inherit;
		cursor: pointer;
		anchor-name: --account;
	}
	.menu {
		/* Browsers without anchor positioning: top right, under the header. */
		position: fixed;
		inset: auto;
		top: 64px;
		right: 16px;
		margin: 0;
		min-width: 220px;
		padding: 8px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
	}
	@supports (anchor-name: --a) {
		.menu {
			position-anchor: --account;
			top: anchor(bottom);
			right: anchor(right);
			margin-top: 8px;
		}
	}
	.menu .who {
		margin: 0;
		padding: 8px 12px;
		color: var(--muted);
		font-size: 13px;
		overflow-wrap: anywhere;
	}
	.badge {
		display: inline-grid;
		place-items: center;
		min-width: 22px;
		height: 22px;
		margin-left: 8px;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--fg);
		color: var(--bg);
		font-size: 12px;
		font-weight: 600;
		line-height: 1;
	}
	.usage {
		display: flex;
		gap: 24px;
		margin: 0 0 8px;
		padding: 0 12px 12px;
		border-bottom: 1px solid var(--line);
	}
	.usage dt {
		color: var(--muted);
		font-size: 13px;
	}
	.usage dd {
		margin: 0;
		font-size: 20px;
		font-weight: 600;
	}
	.menu a,
	.menu button {
		display: block;
		width: 100%;
		padding: 10px 12px;
		border: 0;
		border-radius: 8px;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
	}
	.menu a:hover,
	.menu button:hover {
		background: var(--soft);
	}
	main {
		/* The mockup's 1200px content area plus its 24px padding each side. */
		max-width: 1248px;
		margin: 0 auto;
		padding: 32px 24px;
	}
	@media (max-width: 640px) {
		header {
			padding: 12px 16px;
		}
		.brand {
			width: 100%;
		}
		.tools {
			margin-left: auto;
		}
		main {
			padding: 24px 16px;
		}
	}
	.unpaid {
		margin: 0 0 24px;
		padding: 12px 16px;
		border-radius: 12px;
		background: var(--danger-soft);
		color: var(--danger);
	}
	div.unpaid p {
		margin: 0 0 4px;
	}
	div.unpaid p:last-child {
		margin: 0;
	}
	.unpaid a {
		color: inherit;
		font-weight: 600;
	}
</style>
