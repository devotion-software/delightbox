<script lang="ts">
	// The gallery's Download button (step 18): a zip of the whole album, one folder, or the
	// visitor's favourites, each with its size. In the gallery's own colours.

	type Props = {
		/** The gallery's colour and font variables. */
		style: string;
		options: { label: string; detail: string; href: string }[];
	};
	let { style, options }: Props = $props();

	let dialog = $state<HTMLDialogElement>();

	export function open() {
		dialog?.showModal();
	}
</script>

<dialog bind:this={dialog} {style} aria-labelledby="download-title" closedby="any">
	<h2 id="download-title">Download photos</h2>
	<p>Full-size photos in a zip file. On a phone, one folder at a time is quicker.</p>
	<ul>
		{#each options as option (option.href)}
			<li>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built with resolve() by the page -->
				<a href={option.href} download onclick={() => dialog?.close()}>
					<span class="label">{option.label}</span>
					<span class="detail">{option.detail}</span>
				</a>
			</li>
		{/each}
	</ul>
	<div class="actions">
		<button type="button" onclick={() => dialog?.close()}>Close</button>
	</div>
</dialog>

<style>
	dialog {
		box-sizing: border-box;
		width: min(460px, calc(100vw - 32px));
		padding: 24px;
		border: 1px solid var(--g-line);
		border-radius: min(var(--g-radius), 12px);
		background: var(--g-bg);
		color: var(--g-fg);
		font-family: var(--g-body);
		font-size: 15px;
		line-height: 1.5;
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.5);
	}
	h2 {
		margin: 0 0 4px;
		font-family: var(--g-heading);
		font-size: 24px;
		font-weight: 400;
	}
	p {
		margin: 0 0 16px;
		color: var(--g-muted);
	}
	ul {
		display: grid;
		gap: 8px;
		max-height: min(60vh, 480px);
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	a {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		align-items: baseline;
		justify-content: space-between;
		min-height: 48px;
		box-sizing: border-box;
		padding: 12px 16px;
		border: 1px solid var(--g-line);
		border-radius: min(var(--g-radius), 10px);
		color: var(--g-fg);
		text-decoration: none;
	}
	a:hover {
		border-color: var(--g-fg);
	}
	.label {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.detail {
		color: var(--g-muted);
		white-space: nowrap;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		margin-top: 16px;
	}
	button {
		min-height: 44px;
		padding: 0 18px;
		border: 1px solid var(--g-line);
		border-radius: 999px;
		background: transparent;
		color: var(--g-fg);
		font: inherit;
		cursor: pointer;
	}
	a:focus-visible,
	button:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
</style>
