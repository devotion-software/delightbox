<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Button from '#lib/components/admin/Button.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let name = $state('');
	let copied = $state(false);
	const token = $derived(form && 'token' in form ? form.token : null);
	const error = $derived(form && 'error' in form ? form.error : null);

	const date = (d: Date) =>
		d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

	async function copy() {
		if (!token) return;
		await navigator.clipboard.writeText(token);
		copied = true;
	}
</script>

<svelte:head><title>API keys · {data.appName}</title></svelte:head>

<div class="page">
	<h1>API keys</h1>
	<p class="muted">
		Let your own website list your albums and show your photos. A key can read every album,
		including drafts and private ones, and download originals. It can't change anything or see your
		clients, orders or bills.
	</p>

	{#if token}
		<Notice kind="ok">
			<p><strong>Copy your key now. It won't be shown again.</strong></p>
			<p class="token"><code>{token}</code></p>
			<Button onclick={copy}>{copied ? 'Copied' : 'Copy key'}</Button>
		</Notice>
	{:else if form && 'deleted' in form}
		<Notice kind="ok"><p>Key deleted. It has stopped working.</p></Notice>
	{/if}

	<section aria-labelledby="keys-heading">
		<h2 id="keys-heading">Your keys</h2>
		{#if data.keys.length}
			<ul>
				{#each data.keys as key (key.id)}
					<li>
						<div>
							<strong>{key.name}</strong>
							<span class="muted">
								Ends in {key.lastFour}. Made {date(key.createdAt)}, {key.lastUsedAt
									? `last used ${date(key.lastUsedAt)}`
									: 'never used'}.
							</span>
						</div>
						<form method="POST" action="?/delete" use:enhance>
							<input type="hidden" name="id" value={key.id} />
							<Button type="submit" variant="danger">
								Delete<span class="visually-hidden"> {key.name}</span>
							</Button>
						</form>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">No keys yet.</p>
		{/if}
	</section>

	<section aria-labelledby="new-heading">
		<h2 id="new-heading">New key</h2>
		<form
			class="new"
			method="POST"
			action="?/create"
			use:enhance={() => {
				copied = false;
				return async ({ result, update }) => {
					await update();
					if (result.type === 'success') name = '';
				};
			}}
		>
			<Field
				label="Name"
				hint="Where you'll use it, such as “My website”."
				name="name"
				bind:value={name}
				maxlength={60}
				autocomplete="off"
				{error}
				required
			/>
			<Button type="submit" variant="primary">Create key</Button>
		</form>
	</section>

	<section aria-labelledby="use-heading">
		<h2 id="use-heading">Using a key</h2>
		<p>
			Send it from your website's server, never from code that runs in a visitor's browser: anyone
			who has the key can see all your photos.
		</p>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre tabindex="0"><code
				>curl -H "Authorization: Bearer YOUR_KEY" \
  {data.origin}/api/v1/albums</code
			></pre>
		<dl>
			<dt><code>GET /api/v1/albums</code></dt>
			<dd>Your albums, newest first.</dd>
			<dt><code>GET /api/v1/albums/&#123;id&#125;/photos</code></dt>
			<dd>
				Its photos, with a thumbnail (800 px) and a preview (2,560 px). The links work for at least
				an hour, so fetch them again rather than saving them.
			</dd>
			<dt><code>GET /api/v1/albums/&#123;id&#125;/photos/&#123;photoId&#125;/original</code></dt>
			<dd>Redirects to the original file.</dd>
			<dt><code>GET /api/v1/me/portfolio</code></dt>
			<dd>The albums you chose for your portfolio, in order.</dd>
		</dl>
		<p class="muted">
			Up to 1,200 requests every 10 minutes for each key. The <a
				href={resolve('/api/v1/openapi.json')}
			>
				API document
			</a> describes every field.
		</p>
	</section>
</div>

<style>
	.page {
		max-width: 680px;
	}
	section {
		margin-top: 40px;
		display: grid;
		gap: 16px;
		justify-items: start;
	}
	section > :global(*) {
		margin: 0;
		max-width: 100%;
	}
	.token {
		overflow-wrap: anywhere;
		font-size: 16px;
	}
	ul {
		width: 100%;
		padding: 0;
		list-style: none;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 14px 16px;
	}
	li + li {
		border-top: 1px solid var(--line);
	}
	li strong {
		display: block;
	}
	.new {
		display: grid;
		gap: 16px;
		width: 100%;
		max-width: 420px;
		justify-items: start;
	}
	.new > :global(.field) {
		width: 100%;
	}
	pre {
		box-sizing: border-box;
		width: 100%;
		padding: 16px;
		overflow-x: auto;
		border-radius: 12px;
		background: var(--soft);
	}
	dt {
		overflow-wrap: anywhere;
	}
	dd {
		margin: 4px 0 16px;
	}
	dd:last-child {
		margin-bottom: 0;
	}
</style>
