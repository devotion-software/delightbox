// The editor's eight questions, in order (docs/SPEC.md "Editor flow").

export const STEPS = [
	{ key: 'organise', question: 'How should your photos be organised?' },
	{ key: 'start', question: 'Where would you like to start?' },
	{ key: 'colours', question: 'Choose your colours' },
	{ key: 'fonts', question: 'Choose your fonts' },
	{ key: 'layout', question: 'Shape the layout' },
	{ key: 'page', question: 'Arrange the page' },
	{ key: 'access', question: 'Who can see this album?' },
	{ key: 'actions', question: 'What can clients do?' }
] as const;

export type StepKey = (typeof STEPS)[number]['key'];

export const stepIndex = (key: string | null) =>
	Math.max(
		0,
		STEPS.findIndex((s) => s.key === key)
	);

/** Messages the editor sends to its preview frame. */
export type PreviewMessage =
	| { type: 'design'; design: unknown }
	| { type: 'focal'; x: number; y: number }
	| { type: 'reload' }
	| { type: 'scrollTo'; id: string };
