<script lang="ts">
	import { enhance } from '$app/forms';
	import { tick } from 'svelte';
	import Button from '#lib/components/admin/Button.svelte';
	import MetadataChoice from '#lib/components/admin/MetadataChoice.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Uploads · {data.appName}</title></svelte:head>

<div class="page">
	<h1>Uploads</h1>
	<p class="muted">
		Cameras and phones save details in each file: where and when it was taken, the camera, the
		creator. Choose what new albums remove from files before they upload. Each album can be changed
		on its own page.
	</p>

	<form
		method="POST"
		class="stack"
		use:enhance={() =>
			({ update }) =>
				update({ reset: false })}
		onchange={async (e) => {
			const f = e.currentTarget;
			await tick();
			f.requestSubmit();
		}}
	>
		<MetadataChoice value={data.metadataRemove} />
		<noscript><Button type="submit" variant="primary">Save</Button></noscript>
		{#if form?.notice}<Notice kind="ok"><p>{form.notice}</p></Notice>{/if}
		{#if form?.error}<Notice kind="error"><p>{form.error}</p></Notice>{/if}
	</form>
</div>

<style>
	.page {
		max-width: 680px;
		display: grid;
		gap: 16px;
	}
	.page > :global(*) {
		margin: 0;
	}
	.muted {
		color: var(--muted);
	}
	.stack {
		display: grid;
		gap: 16px;
	}
</style>
