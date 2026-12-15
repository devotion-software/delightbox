<script lang="ts">
	import type { ClientPhoto } from '#lib/gallery/photos.svelte.ts';

	// Asked once, before a visitor's first favourite (when the album does not know their email):
	// the photographer sees whose list it is. In the gallery's own colours.

	type Props = {
		studio: string;
		/** The gallery's colour and font variables. */
		style: string;
		onsave: (name: string, photo: ClientPhoto) => Promise<boolean>;
	};
	let { studio, style, onsave }: Props = $props();

	let dialog = $state<HTMLDialogElement>();
	let photo = $state<ClientPhoto | null>(null);
	let name = $state('');
	let saving = $state(false);
	let error = $state('');

	export function ask(p: ClientPhoto) {
		photo = p;
		error = '';
		dialog?.showModal();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!photo || saving) return;
		if (!name.trim()) {
			error = 'Please enter your name.';
			return;
		}
		saving = true;
		const saved = await onsave(name, photo);
		saving = false;
		if (saved) dialog?.close();
		else error = 'Your favourite was not saved. Please try again.';
	}
</script>

<dialog bind:this={dialog} {style} aria-labelledby="favourites-name-title" closedby="any">
	<form onsubmit={submit}>
		<h2 id="favourites-name-title">Save your favourites</h2>
		<p>Add your name so {studio} knows whose favourites these are.</p>
		<label for="favourites-name">Your name</label>
		<input
			id="favourites-name"
			bind:value={name}
			autocomplete="name"
			maxlength="80"
			aria-invalid={error ? 'true' : undefined}
			aria-describedby={error ? 'favourites-name-error' : undefined}
		/>
		{#if error}<p id="favourites-name-error" class="error" role="alert">{error}</p>{/if}
		<div class="actions">
			<button type="button" onclick={() => dialog?.close()}>Cancel</button>
			<button type="submit" class="primary" disabled={saving}>Save favourite</button>
		</div>
	</form>
</dialog>

<style>
	dialog {
		box-sizing: border-box;
		width: min(420px, calc(100vw - 32px));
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
	form {
		display: grid;
		gap: 8px;
	}
	h2 {
		margin: 0;
		font-family: var(--g-heading);
		font-size: 24px;
		font-weight: 400;
	}
	p {
		margin: 0 0 8px;
		color: var(--g-muted);
	}
	label {
		font-weight: 600;
	}
	input {
		box-sizing: border-box;
		width: 100%;
		min-height: 48px;
		padding: 0 14px;
		border: 1px solid var(--g-muted);
		border-radius: 8px;
		background: var(--g-bg);
		color: var(--g-fg);
		font: inherit;
		font-size: 17px;
	}
	.error {
		margin: 0;
		color: var(--g-fg);
		font-weight: 600;
	}
	.actions {
		display: flex;
		gap: 8px;
		justify-content: flex-end;
		margin-top: 12px;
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
	.primary {
		border-color: var(--g-accent);
		background: var(--g-accent);
		color: var(--g-on-accent);
		font-weight: 600;
	}
	input:focus-visible,
	button:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
</style>
