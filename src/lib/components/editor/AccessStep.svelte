<script lang="ts">
	// Step 7: who can open the gallery. Only "anyone with the link" for now; PINs, passwords
	// and invitations are the next build step.
	let { path, published }: { path: string; published: boolean } = $props();
	const address = $derived(`${location.origin}${path}`);
</script>

<div class="choice">
	<strong>Anyone with the link</strong>
	<p class="muted">
		The address cannot be guessed, so only people you send it to can open the gallery.
	</p>
</div>
<p class="address">{address}</p>
<p class="muted">
	{published
		? 'The gallery is open at this address.'
		: 'This address opens the gallery once you publish it.'}
	A PIN, a password or invitations by email are coming next.
</p>

<style>
	.choice {
		padding: 14px 16px;
		border: 1px solid var(--fg);
		border-radius: 12px;
	}
	.address {
		margin: 0;
		padding: 14px 16px;
		border-radius: 12px;
		background: var(--soft);
		overflow-wrap: anywhere;
	}
	.muted {
		margin: 4px 0 0;
		color: var(--muted);
	}
</style>
