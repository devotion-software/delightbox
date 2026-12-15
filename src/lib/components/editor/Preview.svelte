<script lang="ts">
	import type { PreviewMessage } from '#lib/editor/steps.ts';

	// The live preview: the gallery page in a frame at a computer's or a phone's width,
	// scaled down to fit. The frame tells us when it is ready; then it gets every change.

	let { albumId, onready }: { albumId: string; onready: () => void } = $props();

	let device = $state<'computer' | 'phone'>('computer');
	let frame = $state<HTMLIFrameElement>();
	let width = $state(0);
	let height = $state(0);

	const frameWidth = $derived(device === 'phone' ? 390 : 1280);
	const scale = $derived(width ? Math.min(1, (width - 32) / frameWidth) : 1);

	export function send(message: PreviewMessage) {
		frame?.contentWindow?.postMessage(message, location.origin);
	}

	function onmessage(event: MessageEvent) {
		if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
		if ((event.data as { type?: string }).type === 'ready') onready();
	}
</script>

<svelte:window {onmessage} />

<div class="preview">
	<div class="bar">
		<span class="label" id="preview-label">Preview</span>
		<div class="devices" role="group" aria-label="Preview size">
			<button
				type="button"
				aria-pressed={device === 'computer'}
				onclick={() => (device = 'computer')}
			>
				Computer
			</button>
			<button type="button" aria-pressed={device === 'phone'} onclick={() => (device = 'phone')}>
				Phone
			</button>
		</div>
	</div>
	<div class="stage" bind:clientWidth={width} bind:clientHeight={height}>
		<iframe
			bind:this={frame}
			src="/albums/{albumId}/preview"
			title="Preview of the gallery"
			style:width="{frameWidth}px"
			style:height="{(height - 32) / scale}px"
			style:transform="scale({scale})"
			style:left="{Math.max(16, (width - frameWidth * scale) / 2)}px"
		></iframe>
	</div>
</div>

<style>
	.preview {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--soft);
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 12px 16px 0;
	}
	.label {
		color: var(--muted);
	}
	.devices {
		display: flex;
		gap: 4px;
	}
	.devices button {
		height: 36px;
		padding: 0 14px;
		border: 1px solid var(--line);
		border-radius: 18px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		cursor: pointer;
	}
	.devices button[aria-pressed='true'] {
		border-color: var(--fg);
		background: var(--fg);
		color: var(--bg);
	}
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
	}
	iframe {
		position: absolute;
		top: 16px;
		border: 0;
		border-radius: 4px;
		background: #fff;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.12);
		transform-origin: top left;
	}
</style>
