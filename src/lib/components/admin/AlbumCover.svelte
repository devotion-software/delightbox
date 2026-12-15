<script lang="ts">
	// Until an album has a cover photo (step 8), the dashboard mockup's drawing stands in, in one
	// of its three colourways, chosen from the album ID so it stays the same on every visit.
	const COLOURWAYS = [
		{ bg: '#c4bbae', mid: '#7f7c6a' },
		{ bg: '#9aa1a3', mid: '#565f58' },
		{ bg: '#d3c3ac', mid: '#8c7b62' }
	];
	let { albumId, src = null }: { albumId: string; src?: string | null } = $props();
	// FNV-1a: spreads similar IDs across the colourways far better than summing characters.
	function hash(text: string) {
		let h = 0x811c9dc5;
		for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
		return h >>> 0;
	}
	const colours = $derived(COLOURWAYS[hash(albumId) % COLOURWAYS.length]);
</script>

{#if src}
	<img {src} alt="" loading="lazy" decoding="async" />
{:else}
	<svg viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
		<rect width="120" height="80" fill={colours.bg}></rect>
		<circle cx="88" cy="24" r="8" fill="#efe6d6"></circle>
		<path d="M0 58 Q30 40 68 54 T120 50 V80 H0Z" fill={colours.mid}></path>
	</svg>
{/if}

<style>
	img,
	svg {
		display: block;
		width: 100%;
		aspect-ratio: 3 / 2;
		border-radius: 12px;
	}
	img {
		object-fit: cover;
		background: var(--soft);
	}
</style>
