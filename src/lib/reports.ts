// Content reports (step 24): what a visitor can report a gallery for.
export const REPORT_CATEGORIES = {
	illegal: 'Illegal content',
	child_safety: 'Harms a child',
	copyright: 'Copyright',
	privacy: 'Privacy (a photo of me or my child)',
	other: 'Something else'
} as const;

export type ReportCategory = keyof typeof REPORT_CATEGORIES;
