// The business details behind the terms, privacy and acceptable-use pages (22 Dec 2026).
//
// The pages are drafts until a solicitor has checked them. While `effectiveFrom` or any detail
// below is null they say so at the top, ask search engines not to list them, and nothing links
// to them. Fill in every detail to publish them: the links on the home page, sign-in and
// sign-up then appear by themselves.

type Legal = {
	/** The date they come into force, as YYYY-MM-DD. */
	effectiveFrom: string | null;
	/** The legal name of whoever runs Delightbox: a company or a sole trader. */
	operator: string | null;
	/** Its postal address, and company number if it has one. */
	address: string | null;
	/** Where to write about privacy, complaints and reports. */
	contactEmail: string | null;
	/** Information Commissioner's Office registration, needed to handle personal data. */
	icoNumber: string | null;
	/** Who provides the server, and the country it is in. */
	hosting: string | null;
	/** Where Cloudflare keeps the photos (the bucket's location). */
	photoStorage: string | null;
};

export const LEGAL: Legal = {
	effectiveFrom: null,
	operator: null,
	address: null,
	contactEmail: null,
	icoNumber: null,
	hosting: null,
	photoStorage: null
};

export const isPublished = (legal: Legal) => Object.values(legal).every((v) => !!v?.trim());
export const LEGAL_PUBLISHED = isPublished(LEGAL);

/** A detail, or a visible gap to fill in. */
export const detail = (name: keyof Legal, missing: string) => LEGAL[name] ?? `[${missing}]`;
