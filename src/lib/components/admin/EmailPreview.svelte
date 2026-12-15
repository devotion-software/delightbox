<script lang="ts">
	import { textOn } from '#lib/design/colour.ts';
	import { fillWording, paragraphs, type WordingValues } from '#lib/email/wording.ts';

	// A close likeness of the gallery email (server: email/templates.ts galleryLinkEmail), for the
	// branding page and the send dialog.
	type Props = {
		brand: {
			name: string;
			logo: { url: string; width: number; height: number } | null;
			colour: string | null;
		};
		subject: string;
		message: string;
		values: WordingValues;
		note: string | null;
	};
	let { brand, subject, message, values, note }: Props = $props();
	const bg = $derived(brand.colour ?? '#161616');
</script>

<figure class="email" aria-label="Email preview">
	<figcaption class="visually-hidden">Email preview</figcaption>
	<div class="card">
		{#if brand.logo}
			<img class="logo" src={brand.logo.url} alt={brand.name} />
		{:else}
			<p class="name">{brand.name}</p>
		{/if}
		<p class="subject">{fillWording(subject, values) || 'No subject'}</p>
		{#each paragraphs(fillWording(message, values)) as p, i (i)}
			<p class="para">{p}</p>
		{/each}
		<p><span class="button" style:background={bg} style:color={textOn(bg)}>Open gallery</span></p>
		{#if note}<p class="para">{note}</p>{/if}
		<p class="small">
			{brand.name} shared this gallery with you. Reply to this email to reach them.
		</p>
	</div>
</figure>

<style>
	.email {
		margin: 0;
		padding: 20px;
		border-radius: 12px;
		background: #f3f3f1;
		color: #161616;
		font-family: Inter, Arial, sans-serif;
	}
	.card {
		padding: 24px;
		border-radius: 12px;
		background: #ffffff;
	}
	.card p {
		margin: 0 0 14px;
	}
	.logo {
		display: block;
		max-width: 200px;
		max-height: 64px;
		margin-bottom: 20px;
	}
	.name {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 2px;
		text-transform: uppercase;
	}
	.subject {
		font-size: 20px;
		font-weight: 600;
	}
	.para {
		line-height: 1.5;
		white-space: pre-line;
	}
	.button {
		display: inline-block;
		padding: 12px 24px;
		border-radius: 999px;
		font-weight: 600;
	}
	.small {
		color: #6b6b6b;
		font-size: 14px;
	}
</style>
