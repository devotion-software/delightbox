import { ADMIN_EMAILS, APP_NAME, ORIGIN } from '$app/env/private';
import { REPORT_CATEGORIES, type ReportCategory } from '../reports.ts';
import { contentReports } from './data/index.ts';
import { sendEmail } from './email/index.ts';
import { contentReportEmail } from './email/templates.ts';

/**
 * Records a visitor's report of a gallery and emails the admins (step 24). The gallery was
 * found by its key on the server; the reporter's details stay in the admin area.
 */
export async function reportGallery(
	gallery: { albumId: string; photographerId: string; title: string; businessName: string },
	input: { category: string; details: string; reporterEmail: string }
) {
	const id = await contentReports.create(gallery, {
		category: input.category as ReportCategory,
		details: input.details,
		reporterEmail: input.reporterEmail
	});
	const category = REPORT_CATEGORIES[input.category as ReportCategory];
	const email = contentReportEmail({
		appName: APP_NAME,
		category,
		album: gallery.title,
		studio: gallery.businessName,
		url: `${ORIGIN}/admin/reports/${id}`
	});
	for (const to of ADMIN_EMAILS)
		await sendEmail({ kind: 'content_report', priority: 1, to, ...email });
	return id;
}
