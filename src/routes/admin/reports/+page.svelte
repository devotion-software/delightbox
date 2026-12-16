<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatDate } from '#lib/format.ts';
	import { REPORT_CATEGORIES } from '#lib/reports.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Reports · Admin</title></svelte:head>

<h1>Reports</h1>

{#snippet list(rows: typeof data.reports.open, empty: string)}
	{#if rows.length}
		<ul>
			{#each rows as r (r.id)}
				<li>
					<a href={resolve('/admin/reports/[id]', { id: r.id })}>
						{REPORT_CATEGORIES[r.category]}: “{r.albumTitle ?? 'deleted album'}” by {r.businessName ??
							'deleted account'}
					</a>
					<span class="muted">
						{formatDate(r.createdAt)}{r.resolvedAt
							? ` · resolved ${formatDate(r.resolvedAt)} by ${r.resolvedBy}`
							: ''}
					</span>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">{empty}</p>
	{/if}
{/snippet}

<section aria-labelledby="open-heading">
	<h2 id="open-heading">Open</h2>
	{@render list(data.reports.open, 'No open reports.')}
</section>
<section aria-labelledby="resolved-heading">
	<h2 id="resolved-heading">Resolved</h2>
	{@render list(data.reports.resolved, 'None yet.')}
</section>

<style>
	section {
		margin-top: 32px;
	}
	ul {
		list-style: none;
		margin: 12px 0 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	li {
		display: grid;
		gap: 2px;
	}
	li a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-weight: 600;
	}
	.muted {
		color: var(--muted);
	}
</style>
