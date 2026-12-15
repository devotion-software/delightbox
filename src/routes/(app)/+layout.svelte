<script lang="ts">
	import { resolve } from '$app/paths';
	import '#lib/styles/admin.css';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const links = [
		{ href: resolve('dashboard'), label: 'Albums' },
		{ href: resolve('account/security'), label: 'Security' }
	];
</script>

<div class="admin">
	<header>
		<a class="brand" href={resolve('dashboard')}>{data.businessName}</a>
		<nav aria-label="Main">
			{#each links as link (link.href)}
				<a
					href={link.href}
					aria-current={page.url.pathname.startsWith(link.href) ? 'page' : undefined}
				>
					{link.label}
				</a>
			{/each}
		</nav>
		<form method="POST" action="/signout">
			<button type="submit" class="signout">Sign out</button>
		</form>
	</header>
	<main>
		{@render children()}
	</main>
</div>

<style>
	header {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: 16px;
		padding: 12px 40px;
		border-bottom: 1px solid var(--line);
	}
	.brand {
		font-weight: 700;
		text-decoration: none;
	}
	nav {
		display: flex;
		gap: 4px;
	}
	nav a {
		padding: 10px 16px;
		border-radius: 999px;
		color: var(--muted);
		text-decoration: none;
	}
	nav a[aria-current='page'] {
		background: var(--soft);
		color: var(--fg);
	}
	form {
		justify-self: end;
	}
	.signout {
		min-height: 44px;
		padding: 0 18px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		cursor: pointer;
	}
	main {
		padding: 32px 40px;
	}
	@media (max-width: 640px) {
		header {
			grid-template-columns: 1fr auto;
			padding: 12px 16px;
		}
		nav {
			grid-column: 1 / -1;
			grid-row: 2;
		}
		main {
			padding: 24px 16px;
		}
	}
</style>
