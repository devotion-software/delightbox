<script lang="ts">
	import { SCENES, type SceneName } from './scenes.ts';

	let { name }: { name: SceneName } = $props();
	const s = $derived(SCENES[name]);
</script>

<svg
	viewBox="0 0 {s.width} {s.height}"
	preserveAspectRatio="xMidYMid slice"
	role="img"
	aria-label={s.alt}
>
	{#if name === 'shore'}
		<rect width="1600" height="900" fill="#f0b48c" />
		<rect width="1600" height="230" fill="#8d9fb0" />
		<path d="M0 230h1600v110H0z" fill="#c9a9a0" />
		<circle cx="1130" cy="430" r="92" fill="#fff1cf" />
		<path d="M0 470h1600v230H0z" fill="#2f6470" />
		<path d="M0 470 190 380l150 30 130 60z" fill="#3c5560" />
		<path
			d="M960 500h340M1010 540h260M940 585h400M1040 630h220"
			stroke="#f7d9b0"
			stroke-width="9"
			stroke-linecap="round"
		/>
		<path d="M0 660q400-50 800 0t800-10v250H0z" fill="#e6d2b4" />
		<path d="M0 660q400-50 800 0t800-10v24q-400-40-800 10T0 688z" fill="#f8efe0" />
		<g transform="translate(560 430)">
			<path
				d="M58 88c-22 4-30 26-30 60l6 96h14l4 116h20l6-100 6 100h20l4-210c0-40-14-60-50-62z"
				fill="#1f2a35"
			/>
			<circle cx="70" cy="56" r="27" fill="#a8704f" />
			<path d="M43 52c0-40 54-40 54-4-18-10-34-8-54 4z" fill="#3a2620" />
			<path
				d="M146 104c-20 4-26 24-22 52l8 54-44 150h150l-52-150 6-60c2-30-14-48-46-46z"
				fill="#fbf6ec"
			/>
			<circle cx="152" cy="74" r="25" fill="#e5b896" />
			<path
				d="M126 74c-4-40 56-42 54 2 2 26 6 40 14 54-22-4-26-30-30-56-14 2-26 0-38 0z"
				fill="#7a3f2a"
			/>
			<path d="M112 214l26 14" stroke="#e5b896" stroke-width="13" stroke-linecap="round" />
		</g>
	{:else if name === 'lighthouse'}
		<rect width="800" height="1100" fill="#a9c3c9" />
		<path d="M0 300q160-60 330-10t470-40v220H0z" fill="#c8d8d8" />
		<path d="M0 760h800v340H0z" fill="#2f6470" />
		<path d="M250 1100q20-250 210-300 180-40 340 10v290z" fill="#5c6f4c" />
		<path d="M250 1100q20-250 210-300-70 120-60 300z" fill="#43523a" />
		<path d="m500 330-34 480h168l-34-480z" fill="#f7f3e9" />
		<path d="m491 450-9 126h136l-9-126zM473 702l-7 108h168l-7-108z" fill="#b8453c" />
		<path d="M480 318h140v18H480z" fill="#28333c" />
		<path d="M506 250h88v68h-88z" fill="#ffe39a" />
		<path d="M494 250q56-70 112 0z" fill="#28333c" />
	{:else if name === 'boats'}
		<rect width="1200" height="800" fill="#d8e3e0" />
		<path d="M0 330 260 240l240 60 330-90 370 110v90H0z" fill="#86a19c" />
		<path d="M0 390h1200v410H0z" fill="#47808a" />
		<path d="M0 560h1200v240H0z" fill="#35697a" />
		{#each [[250, 330, 0.8], [830, 290, 0.95], [520, 380, 1.4]] as [x, y, k] (x)}
			<g transform="translate({x} {y}) scale({k})">
				<path d="M0-90v190H-70z" fill="#fdf8ee" />
				<path d="M10-110v210h90z" fill="#e2965a" />
				<path d="M-84 110h200l-34 40H-54z" fill="#26343f" />
			</g>
		{/each}
	{:else if name === 'flowers'}
		<rect width="800" height="1000" fill="#54616a" />
		<path d="M0 780h800v220H0z" fill="#d9c7ab" />
		<g stroke="#7f9a72" stroke-width="12" fill="none">
			<path
				d="M400 640Q360 460 240 370M400 640q10-190 10-330M400 640q50-170 170-260M400 640q-30-120-50-200M400 640q50-120 80-170"
			/>
		</g>
		<g fill="#93ad82">
			<path
				d="M300 520q-110-10-150 60 100 30 150-60zM500 510q120-30 160 40-90 50-160-40zM440 330q10-100 80-130 20 90-80 130z"
			/>
		</g>
		{#each [[235, 360, 78, '#f4d9d0'], [410, 270, 92, '#fbf1e4'], [580, 365, 84, '#d9677a'], [340, 445, 70, '#d9677a'], [490, 465, 76, '#f4d9d0']] as [x, y, r, c] (x)}
			<g transform="translate({x} {y})">
				<circle {r} fill={String(c)} />
				<circle r={Number(r) * 0.62} fill="#000" opacity=".07" />
				<circle r={Number(r) * 0.3} fill="#e8b04a" />
			</g>
		{/each}
		<path
			d="M310 610h180q-14 60 16 120 34 130-46 170H340q-80-40-46-170 30-60 16-120z"
			fill="#eef0ea"
		/>
		<path d="M494 680q90-10 70 90-10 50-60 50" fill="none" stroke="#eef0ea" stroke-width="22" />
	{:else if name === 'marquee'}
		<rect width="1200" height="800" fill="#1d2b45" />
		<g fill="#f6e7c1">
			<circle cx="140" cy="110" r="4" /><circle cx="330" cy="60" r="3" />
			<circle cx="620" cy="90" r="4" /><circle cx="890" cy="50" r="3" />
			<circle cx="1080" cy="140" r="4" /><circle cx="470" cy="160" r="3" />
		</g>
		<path d="M0 640q300-60 600-30t600-10v200H0z" fill="#1f3a34" />
		<path d="M250 400 430 240l170 90 170-90 180 160v250H250z" fill="#f3dfb4" />
		<path d="M250 400 430 240l80 160zM600 330l170-90 60 160H510z" fill="#fbf1d8" />
		<path d="M520 650V470q80-80 160 0v180z" fill="#e59a4e" />
		<path
			d="M0 300q220 110 430-60M770 240q220 170 430 50"
			fill="none"
			stroke="#6d7690"
			stroke-width="4"
		/>
		<g fill="#ffd98a">
			{#each [[60, 322], [150, 343], [250, 340], [345, 300], [860, 300], [950, 338], [1050, 345], [1140, 318]] as [x, y] (x)}
				<circle cx={x} cy={y} r="11" />
			{/each}
		</g>
		<g fill="#1a2436">
			<circle cx="575" cy="545" r="16" /><path d="M555 566h40l6 84h-52z" />
			<circle cx="627" cy="548" r="15" /><path d="M610 568h34l18 82h-66z" />
		</g>
	{:else if name === 'rings'}
		<rect width="1000" height="800" fill="#c5b8c4" />
		<path
			d="M500 690C250 690 130 520 150 380 180 210 340 120 500 120s320 90 350 260c20 140-100 310-350 310z"
			fill="#f2e6df"
		/>
		<g stroke="#d9c0b8" stroke-width="10" fill="none">
			<path d="M500 690 230 240M500 690 370 145M500 690V122M500 690l130-545M500 690l270-450" />
		</g>
		<circle cx="430" cy="420" r="104" fill="none" stroke="#c8963e" stroke-width="26" />
		<circle cx="565" cy="440" r="92" fill="none" stroke="#a9adb5" stroke-width="22" />
		<path
			d="M344 362a104 104 0 0 1 60-43"
			stroke="#f3d590"
			stroke-width="10"
			fill="none"
			stroke-linecap="round"
		/>
		<path d="m565 318 28 26-28 32-28-32z" fill="#eaf6f8" />
	{:else}
		<rect width="800" height="1100" fill="#e9c9a6" />
		<circle cx="250" cy="260" r="80" fill="#fff1cf" />
		<path d="M0 640h800v460H0z" fill="#3b7480" />
		<path d="M800 380 560 430l-60 90-70 40-30 130-60 60-40 350h500z" fill="#7a6a58" />
		<path d="M800 380 560 430l-60 90 90-20 210-50z" fill="#76854f" />
		<path d="M500 520 430 560l-30 130 90-60zM560 640l-90 130-20 330h90z" fill="#5d5044" />
		<path d="M200 1100q60-60 150-40t150-30l-20 70z" fill="#f8efe0" />
		<g fill="none" stroke="#fdf8ee" stroke-width="11" stroke-linecap="round">
			<path
				d="M150 440q36-36 60 0 30-40 64-6M330 330q26-26 44 0 22-28 46-4M90 580q22-22 38 0 18-24 40-4"
			/>
		</g>
	{/if}
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: 100%;
	}
</style>
