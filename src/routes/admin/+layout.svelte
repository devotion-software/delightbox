<script lang="ts">
	import '#lib/styles/admin.css';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const links = [
		{ href: resolve('/admin'), label: 'Accounts' },
		{ href: resolve('/admin/reports'), label: 'Reports' },
		{ href: resolve('/admin/invites'), label: 'Invites' }
	];
	const current = (href: string) =>
		href === '/admin'
			? page.url.pathname === '/admin' || page.url.pathname.startsWith('/admin/accounts')
			: page.url.pathname.startsWith(href);
</script>

<div class="admin" data-theme="light" data-backdrop="contours">
	<header>
		<span class="brand">{data.appName} admin</span>
		<nav aria-label="Admin">
			{#each links as link (link.href)}
				<a href={link.href} aria-current={current(link.href) ? 'page' : undefined}>
					{link.label}{#if link.label === 'Reports' && data.summary.openReports}
						<span class="count">{data.summary.openReports}</span>{/if}
				</a>
			{/each}
		</nav>
		<div class="tools">
			<span class="muted">{data.adminEmail}</span>
			<a href={resolve('dashboard')}>Back to the app</a>
		</div>
	</header>
	<main>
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
		font-weight: 600;
	}
	nav {
		display: flex;
		gap: 4px;
	}
	nav a {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 16px;
		border-radius: 999px;
		text-decoration: none;
		color: var(--muted);
	}
	nav a[aria-current='page'] {
		background: var(--soft);
		color: var(--fg);
	}
	.count {
		padding: 0 8px;
		border-radius: 999px;
		background: var(--danger);
		color: white;
		font-size: 13px;
	}
	.tools {
		display: flex;
		align-items: center;
		gap: 16px;
	}
	.tools a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.muted {
		color: var(--muted);
	}
	main {
		padding: 32px 40px 64px;
		max-width: 1200px;
	}
	@media (max-width: 700px) {
		header,
		main {
			padding-left: 16px;
			padding-right: 16px;
		}
	}
</style>
