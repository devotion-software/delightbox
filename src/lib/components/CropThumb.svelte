<script lang="ts">
	import type { Crop } from '#lib/price-list.ts';

	// A print's crop as a small picture (step 33): the photo's thumbnail, cut to the crop.
	let {
		src,
		width,
		height,
		crop,
		size = 56
	}: { src: string; width: number; height: number; crop: Crop; size?: number } = $props();
</script>

<span
	class="crop-thumb"
	style:width="{size}px"
	style:max-height="{size * 1.5}px"
	style:aspect-ratio="{crop.w * width} / {crop.h * height}"
>
	<img
		{src}
		alt=""
		style:width="{100 / crop.w}%"
		style:left="{(-crop.x / crop.w) * 100}%"
		style:top="{(-crop.y / crop.h) * 100}%"
	/>
</span>

<style>
	.crop-thumb {
		position: relative;
		display: inline-block;
		flex: none;
		overflow: hidden;
		border-radius: 6px;
		background: #f3f3f1;
	}
	img {
		position: absolute;
		width: auto;
		height: auto;
		max-width: none;
	}
</style>
