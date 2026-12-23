<script lang="ts">
	import { flushSync } from 'svelte';
	import { resolve } from '$app/paths';
	import { billForAverage, formatPence, GB } from '#lib/billing.ts';
	import Scene from '#lib/components/home/Scene.svelte';
	import { SCENES, type SceneName } from '#lib/components/home/scenes.ts';
	import { designVars, styleAttr } from '#lib/design/css.ts';
	import { fontFaces } from '#lib/design/fonts.ts';
	import {
		STARTING_POINTS,
		startingDesign,
		type StartingPoint
	} from '#lib/design/starting-points.ts';
	import { LEGAL_PUBLISHED } from '#lib/legal.ts';
	import type { PageProps } from './$types';

	// The home page is its own demo: it is drawn from the same design settings as a gallery, so
	// choosing a look restyles the whole page (docs/DECISIONS.md, 22 Dec 2026).

	let { data }: PageProps = $props();

	const LOOKS: Record<StartingPoint, { label: string; about: string }> = {
		editorial: { label: 'Editorial', about: 'Centred, with a classic serif and natural columns.' },
		studio: { label: 'Studio', about: 'A side menu, even squares and file names.' },
		cinematic: { label: 'Cinematic', about: 'Dark, edge to edge, with the title on the cover.' }
	};
	const designs = Object.fromEntries(STARTING_POINTS.map((p) => [p, startingDesign(p)])) as Record<
		StartingPoint,
		ReturnType<typeof startingDesign>
	>;
	// Browsers fetch a font only once something uses it.
	const faces = [
		...new Set(STARTING_POINTS.flatMap((p) => fontFaces(designs[p]).split('\n')))
	].join('\n');

	let look = $state<StartingPoint>('editorial');
	const design = $derived(designs[look]);

	/** Changes the look in one cross-fade where the browser can, and motion is welcome. */
	function choose(next: StartingPoint) {
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (still || !document.startViewTransition) look = next;
		else document.startViewTransition(() => flushSync(() => (look = next)));
	}

	const photos: SceneName[] = ['lighthouse', 'boats', 'flowers', 'rings', 'cliffs', 'marquee'];
	const folders = ['Getting ready', 'Ceremony', 'Party'];

	// Slider stops, so small and large studios both get a useful range.
	const SIZES = [1, 10, 25, 50, 100, 200, 300, 500, 750, 1000, 2000];
	let size = $state(4);
	const gb = $derived(SIZES[size]);
	const sizeLabel = $derived(gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`);
	const bill = $derived(billForAverage(gb * GB));
</script>

<svelte:head>
	<title>{data.appName}: photo galleries for photographers</title>
	<meta
		name="description"
		content="Deliver photos to your clients in galleries you design. Sell downloads and prints with no commission. 1 GB free, then 5p per GB a month."
	/>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- our own font table, no user text -->
	{@html `<style>${faces}</style>`}
</svelte:head>

<div class="home {look}" style={styleAttr(designVars(design))}>
	<header>
		<span class="brand">{data.appName}</span>
		{#if data.signedIn}
			<a href={resolve('/(app)/dashboard')}>Your albums</a>
		{:else}
			<a href={resolve('/(auth)/signin')}>Sign in</a>
		{/if}
	</header>

	<main>
		<section class="intro">
			<h1>Send clients their photos in a gallery that looks like yours</h1>
			<p>
				Share an album, let clients pick favourites, and sell downloads and prints. {data.appName}
				takes no commission.
			</p>
			{#if data.signedIn}
				<a class="button" href={resolve('/(app)/dashboard')}>Go to your albums</a>
			{:else}
				<a class="button" href={resolve('/(auth)/signup')}>Create an account</a>
				<p class="small">Invite only for now, so you'll need a code.</p>
			{/if}
		</section>

		<fieldset class="looks">
			<legend>Choose a look. This whole page is drawn with it.</legend>
			<div class="options">
				{#each STARTING_POINTS as point (point)}
					<label>
						<input
							type="radio"
							name="look"
							value={point}
							checked={look === point}
							onchange={() => choose(point)}
						/>
						<span>{LOOKS[point].label}</span>
					</label>
				{/each}
			</div>
			<p class="small" aria-live="polite">{LOOKS[look].about}</p>
		</fieldset>

		<section class="album" aria-label="Sample album">
			<div class="cover">
				{#if look !== 'studio'}<Scene name="shore" />{/if}
				<div class="title">
					<h2>Isla &amp; Rowan</h2>
					<p>5 September 2026</p>
				</div>
			</div>
			<ul class="menu" aria-label="Folders in the sample album">
				<li class="current">All</li>
				{#each folders as f (f)}<li>{f}</li>{/each}
			</ul>
			<div class="photos">
				{#each photos as name, i (name)}
					<figure style="--w:{SCENES[name].width};--h:{SCENES[name].height}">
						<div class="frame"><Scene {name} /></div>
						{#if design.showFilenames}<figcaption>IR_0{i + 41}.jpg</figcaption>{/if}
					</figure>
				{/each}
			</div>
		</section>

		<section class="more">
			<h2>Design it once, or start fresh each time</h2>
			<p>
				These three looks are starting points. Change the colours, fonts, layout and order of
				everything, add your logo and your own fonts, then save the result as a preset for the next
				shoot.
			</p>
		</section>

		<section class="does">
			<h2>What your clients can do</h2>
			<dl>
				<div>
					<dt>Open the gallery</dt>
					<dd>By link, PIN, password or named emails. You choose for each album.</dd>
				</div>
				<div>
					<dt>Pick favourites</dt>
					<dd>You get the file names, ready to paste into Lightroom.</dd>
				</div>
				<div>
					<dt>Download</dt>
					<dd>One photo, a folder or the whole album, free or at your price.</dd>
				</div>
				<div>
					<dt>Order prints</dt>
					<dd>
						They choose sizes and crops from your price list. You get the cropped files to print
						wherever you like.
					</dd>
				</div>
			</dl>
		</section>

		<section class="price">
			<h2>Pay for what you store</h2>
			<p>
				The first 1 GB is free. After that it's 5p per GB a month, with a £1 minimum. When clients
				buy, the money goes to your own Stripe account, or they pay you directly.
			</p>
			<div class="sum">
				<label for="size">Originals stored</label>
				<input
					id="size"
					type="range"
					min="0"
					max={SIZES.length - 1}
					bind:value={size}
					aria-valuetext="{sizeLabel}, {formatPence(bill)} a month"
				/>
				<output for="size">
					<strong>{sizeLabel}</strong>
					<span>{bill ? `${formatPence(bill)} a month` : 'Free'}</span>
				</output>
			</div>
		</section>

		<section class="keep">
			<h2>Your photos stay yours</h2>
			<p>
				Originals are stored privately at full quality, with a nightly backup. Export every file and
				record whenever you like, and delete your account yourself.
			</p>
		</section>
	</main>

	<footer>
		<span>{data.appName}</span>
		{#if LEGAL_PUBLISHED}
			<a href={resolve('/(legal)/terms')}>Terms</a>
			<a href={resolve('/(legal)/privacy')}>Privacy</a>
			<a href={resolve('/(legal)/acceptable-use')}>Acceptable use</a>
		{/if}
	</footer>
</div>

<style>
	:global(body) {
		margin: 0;
	}
	.home {
		--pad: clamp(20px, 4vw, 56px);
		--gap-section: clamp(72px, 10vw, 136px);
		min-height: 100vh;
		background: var(--g-bg);
		color: var(--g-fg);
		font-family: var(--g-body);
		font-size: 17px;
		line-height: 1.55;
		text-align: var(--g-align);
		-webkit-font-smoothing: antialiased;
	}
	.home :global(*) {
		box-sizing: border-box;
	}
	a {
		color: inherit;
		text-underline-offset: 4px;
	}
	.home :focus-visible,
	.options input:focus-visible + span {
		outline: 3px solid var(--g-accent);
		outline-offset: 3px;
	}
	h1,
	h2 {
		margin: 0;
		font-family: var(--g-heading);
		font-weight: 500;
		text-wrap: balance;
	}
	h1 {
		font-size: clamp(40px, 6.6vw, 92px);
		line-height: 1.02;
		letter-spacing: -0.02em;
	}
	h2 {
		font-size: clamp(30px, 3.6vw, 48px);
		line-height: 1.1;
		letter-spacing: -0.01em;
	}
	.studio h1 {
		font-size: clamp(36px, 5.2vw, 72px);
		letter-spacing: -0.035em;
	}
	.cinematic h1 {
		font-size: clamp(36px, 5.6vw, 78px);
		font-weight: 700;
		letter-spacing: -0.035em;
	}
	.cinematic h2 {
		font-weight: 700;
		letter-spacing: -0.025em;
	}
	p {
		margin: 0;
		text-wrap: pretty;
	}
	.small {
		color: var(--g-muted);
		font-size: 15px;
	}
	header,
	footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px;
		padding: 12px var(--pad);
	}
	header a,
	footer a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.brand {
		font-family: var(--g-heading);
		font-size: 24px;
		font-weight: 600;
	}

	.intro {
		display: grid;
		gap: 24px;
		justify-items: var(--items, start);
		padding: clamp(40px, 7vw, 96px) var(--pad) clamp(40px, 5vw, 72px);
	}
	.editorial {
		--items: center;
	}
	.intro h1 {
		max-width: 15ch;
	}
	.editorial .intro h1 {
		max-width: 18ch;
	}
	.intro p {
		max-width: 48ch;
	}
	.button {
		display: inline-flex;
		align-items: center;
		min-height: 52px;
		padding: 0 28px;
		border-radius: var(--g-radius);
		background: var(--g-accent);
		color: var(--g-on-accent);
		font-weight: 600;
		text-decoration: none;
	}
	.button:hover {
		text-decoration: underline;
	}
	.intro .button + .small {
		margin-top: -12px;
	}

	.looks {
		display: grid;
		gap: 12px;
		justify-items: var(--items, start);
		margin: 0;
		padding: 0 var(--pad) 28px;
		border: 0;
	}
	.looks legend {
		width: 100%;
		margin-bottom: 12px;
		padding: 0;
		font-weight: 600;
	}
	.options {
		display: flex;
		border: 1px solid var(--g-fg);
		border-radius: var(--g-radius);
		overflow: hidden;
	}
	.options label {
		position: relative;
		cursor: pointer;
	}
	.options input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.options span {
		display: flex;
		align-items: center;
		min-height: 48px;
		padding: 0 clamp(16px, 3vw, 28px);
	}
	.options input:checked + span {
		background: var(--g-fg);
		color: var(--g-bg);
	}
	.options input:focus-visible + span {
		outline-offset: -5px;
	}
	.options input:checked:focus-visible + span {
		outline-color: var(--g-bg);
	}

	/* The sample album, arranged by each look as a gallery would be. */
	.album {
		padding: 0 var(--pad);
	}
	.cover {
		position: relative;
	}
	.cover > :global(svg) {
		height: clamp(260px, 46vw, 640px);
	}
	.title {
		padding: 28px 0 8px;
	}
	.title h2 {
		font-size: clamp(36px, 5vw, 64px);
	}
	.title p {
		color: var(--g-muted);
	}
	.menu {
		display: flex;
		flex-wrap: wrap;
		justify-content: var(--items, start);
		gap: 4px 28px;
		margin: 0;
		padding: 12px 0 24px;
		list-style: none;
		color: var(--g-muted);
	}
	.menu li {
		padding: 6px 0;
	}
	.menu .current {
		color: var(--g-fg);
		box-shadow: 0 2px 0 var(--g-accent);
	}
	figure {
		margin: 0;
	}
	.frame {
		overflow: hidden;
		border-radius: var(--g-radius);
		aspect-ratio: var(--w) / var(--h);
	}
	figcaption {
		padding: 8px 0 4px;
		color: var(--g-muted);
		font-size: 14px;
	}
	.editorial .photos {
		columns: 3;
		column-gap: var(--g-gap);
	}
	.editorial figure {
		margin-bottom: var(--g-gap);
		break-inside: avoid;
	}
	.studio .album {
		display: grid;
		grid-template-columns: 220px 1fr;
		grid-template-rows: auto 1fr;
		gap: 0 40px;
	}
	.studio .title {
		padding-top: 0;
	}
	.studio .title h2 {
		font-size: 30px;
	}
	.studio .menu {
		flex-direction: column;
		grid-column: 1;
	}
	.studio .menu .current {
		box-shadow: none;
		font-weight: 600;
	}
	.studio .photos {
		display: grid;
		grid-area: 1 / 2 / 3 / 3;
		grid-template-columns: repeat(3, 1fr);
		gap: 16px var(--g-gap);
	}
	.studio .frame {
		aspect-ratio: 1;
	}
	.cinematic .album {
		padding: 0;
	}
	.cinematic .title {
		position: absolute;
		inset: auto 0 0;
		padding: 96px var(--pad) 28px;
		background: linear-gradient(transparent, rgb(0 0 0 / 72%));
		color: #fff;
	}
	.cinematic .title p {
		color: inherit;
	}
	.cinematic .menu {
		padding-inline: var(--pad);
	}
	.cinematic .photos {
		display: flex;
		flex-wrap: wrap;
		gap: var(--g-gap);
	}
	.cinematic figure {
		flex: calc(var(--w) / var(--h)) 1 calc(var(--w) / var(--h) * 22vw);
	}

	.more,
	.price,
	.keep {
		display: grid;
		gap: 20px;
		justify-items: var(--items, start);
		padding: var(--gap-section) var(--pad) 0;
	}
	.more p,
	.price > p,
	.keep p {
		max-width: 60ch;
	}
	.does {
		padding: var(--gap-section) var(--pad) 0;
	}
	.does dl {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 32px clamp(32px, 6vw, 96px);
		max-width: 1040px;
		margin: 40px 0 0;
	}
	.editorial .does dl {
		margin-inline: auto;
	}
	dt {
		font-family: var(--g-heading);
		font-size: 24px;
		font-weight: 600;
		line-height: 1.3;
	}
	dd {
		margin: 6px 0 0;
		text-wrap: pretty;
	}
	.sum {
		display: grid;
		gap: 12px;
		width: 100%;
		max-width: 640px;
		margin-top: 12px;
	}
	.sum input {
		width: 100%;
		height: 44px;
		margin: 0;
		accent-color: var(--g-accent);
		cursor: pointer;
	}
	.sum output {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 16px;
		font-family: var(--g-heading);
		font-size: clamp(24px, 4vw, 38px);
		font-variant-numeric: tabular-nums;
	}
	.sum strong {
		font-weight: 500;
	}
	footer {
		flex-wrap: wrap;
		justify-content: flex-start;
		margin-top: var(--gap-section);
		padding-block: 24px;
		border-top: 1px solid var(--g-line);
		color: var(--g-muted);
	}

	@media (max-width: 720px) {
		.editorial .photos {
			columns: 2;
		}
		.studio .album {
			display: block;
		}
		.studio .menu {
			flex-direction: row;
		}
		.studio .photos {
			grid-template-columns: repeat(2, 1fr);
		}
		.cinematic figure {
			flex-basis: calc(var(--w) / var(--h) * 40vw);
		}
		.does dl {
			grid-template-columns: 1fr;
		}
	}
	:global(::view-transition-old(root)),
	:global(::view-transition-new(root)) {
		animation-duration: 0.45s;
	}
</style>
