<script lang="ts">
	import { moveCrop, zoomCrop, type Crop } from '#lib/price-list.ts';

	// The print crop (step 32): the photo with a frame of the print's shape. Drag to move, pinch
	// or the mouse wheel to zoom; arrow keys move and + and − zoom from the keyboard. The crop
	// never leaves the photo. Fractions of the photo, so it means the same on the original.

	type Props = {
		src: string;
		/** The photo as shown, to keep its shape. */
		photo: { width: number; height: number };
		crop: Crop;
		/** The biggest crop of this shape that fits: zooming out stops there. */
		full: Crop;
		/** What the photo is, for screen readers. */
		label: string;
		describedby?: string;
	};
	let { src, photo, crop = $bindable(), full, label, describedby }: Props = $props();

	let stage = $state<HTMLDivElement>();
	// Pointers down on the photo. Not shown, so not reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- only read in event handlers
	const pointers = new Map<number, { x: number; y: number }>();

	const distance = () => {
		const [a, b] = [...pointers.values()];
		return Math.hypot(a.x - b.x, a.y - b.y);
	};

	function onpointerdown(e: PointerEvent) {
		try {
			stage?.setPointerCapture(e.pointerId);
		} catch {
			// A pointer the browser no longer tracks: moves still arrive while it is over the photo.
		}
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
	}

	function onpointermove(e: PointerEvent) {
		const last = pointers.get(e.pointerId);
		if (!last || !stage) return;
		const rect = stage.getBoundingClientRect();
		if (pointers.size === 1) {
			crop = moveCrop(crop, (e.clientX - last.x) / rect.width, (e.clientY - last.y) / rect.height);
			pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		} else if (pointers.size === 2) {
			const before = distance();
			pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			const after = distance();
			if (before > 0) crop = zoomCrop(crop, after / before, full);
		}
	}

	function onpointerup(e: PointerEvent) {
		pointers.delete(e.pointerId);
	}

	function onkeydown(e: KeyboardEvent) {
		const step = e.shiftKey ? 0.1 : 0.02;
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		};
		if (e.key in moves) {
			const [dx, dy] = moves[e.key];
			crop = moveCrop(crop, dx, dy);
		} else if (e.key === '+' || e.key === '=') crop = zoomCrop(crop, 1.1, full);
		else if (e.key === '-' || e.key === '_') crop = zoomCrop(crop, 1 / 1.1, full);
		else return;
		e.preventDefault();
	}

	// The wheel zooms. Added by hand: the page must not scroll while zooming.
	$effect(() => {
		const el = stage;
		if (!el) return;
		const onwheel = (e: WheelEvent) => {
			e.preventDefault();
			crop = zoomCrop(crop, Math.exp(-e.deltaY * 0.002), full);
		};
		el.addEventListener('wheel', onwheel, { passive: false });
		return () => el.removeEventListener('wheel', onwheel);
	});

	const pct = (n: number) => `${(n * 100).toFixed(3)}%`;
</script>

<!-- A custom keyboard widget: role="application" passes arrow keys to it in screen readers. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="stage"
	bind:this={stage}
	style:aspect-ratio="{photo.width} / {photo.height}"
	style:--photo-aspect={photo.width / photo.height}
	role="application"
	aria-roledescription="crop"
	aria-label="Crop of {label}"
	aria-describedby={describedby}
	tabindex="0"
	{onpointerdown}
	{onpointermove}
	{onpointerup}
	onpointercancel={onpointerup}
	{onkeydown}
>
	<img {src} alt="" draggable="false" />
	<div
		class="frame"
		style:left={pct(crop.x)}
		style:top={pct(crop.y)}
		style:width={pct(crop.w)}
		style:height={pct(crop.h)}
	></div>
</div>

<style>
	.stage {
		position: relative;
		width: min(100%, calc(var(--crop-height, 46dvh) * var(--photo-aspect)));
		margin: 0 auto;
		overflow: hidden;
		touch-action: none;
		user-select: none;
		cursor: move;
		background: #000;
	}
	.stage:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 3px;
	}
	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.frame {
		position: absolute;
		box-sizing: border-box;
		border: 2px solid #fff;
		box-shadow:
			0 0 0 1px rgb(0 0 0 / 0.6),
			0 0 0 9999px rgb(0 0 0 / 0.55);
		pointer-events: none;
	}
</style>
