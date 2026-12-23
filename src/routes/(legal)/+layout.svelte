<script lang="ts">
	import '#lib/styles/admin.css';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { formatDate } from '#lib/format.ts';
	import { LEGAL, LEGAL_PUBLISHED } from '#lib/legal.ts';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	const pages = [
		{ href: resolve('/(legal)/terms'), label: 'Terms' },
		{ href: resolve('/(legal)/privacy'), label: 'Privacy' },
		{ href: resolve('/(legal)/acceptable-use'), label: 'Acceptable use' }
	];
</script>

<svelte:head>
	{#if !LEGAL_PUBLISHED}<meta name="robots" content="noindex" />{/if}
</svelte:head>

<div class="admin" data-theme={data.theme}>
	<header>
		<a class="brand" href={resolve('/')}>{data.appName}</a>
		<nav aria-label="Policies">
			{#each pages as p (p.href)}
				<a href={p.href} aria-current={page.url.pathname === p.href ? 'page' : undefined}>
					{p.label}
				</a>
			{/each}
		</nav>
	</header>
	<main class="prose">
		{#if LEGAL_PUBLISHED}
			<p class="muted">In force from {formatDate(LEGAL.effectiveFrom!)}.</p>
		{:else}
			<Notice>
				<p>
					<strong>Draft, not in force.</strong> A solicitor hasn't checked this page yet, and the gaps
					in [square brackets] are still to be filled in.
				</p>
			</Notice>
		{/if}
		{@render children()}
	</main>
</div>

<style>
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 32px;
		padding: 8px 24px;
		border-bottom: 1px solid var(--line);
	}
	header a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		text-decoration: none;
	}
	.brand {
		font-weight: 700;
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0 24px;
	}
	nav a[aria-current] {
		text-decoration: underline;
	}
	.prose {
		max-width: 680px;
		margin: 0 auto;
		padding: 48px 24px 96px;
		font-size: 16px;
		line-height: 1.65;
	}
	.prose :global(h1) {
		margin: 32px 0 16px;
		font-size: 34px;
	}
	.prose :global(h2) {
		margin: 40px 0 8px;
		font-size: 20px;
	}
	.prose :global(li) {
		margin-bottom: 8px;
	}
	.prose :global(ul) {
		margin: 0 0 16px;
		padding-left: 22px;
	}
	.prose :global(table) {
		width: 100%;
		margin-bottom: 16px;
		border-collapse: collapse;
	}
	.prose :global(th),
	.prose :global(td) {
		padding: 10px 16px 10px 0;
		border-bottom: 1px solid var(--line);
		text-align: left;
		vertical-align: top;
	}
</style>
