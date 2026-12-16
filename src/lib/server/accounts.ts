import { APP_NAME } from '$app/env/private';
import { createAccountDeletion } from './account-deletion.ts';
import * as data from './data/index.ts';
import { sendEmail } from './email/index.ts';
import { deleteSoon } from './jobs/index.ts';
import { stripeBilling } from './stripe.ts';

/** Account deletion (step 25), wired to the app's data, Stripe and email. */
export const accountDeletion = createAccountDeletion({
	data,
	stripeBilling,
	sendEmail,
	deleteFilesSoon: deleteSoon,
	appName: APP_NAME
});
