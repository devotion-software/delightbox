import { getRequestEvent } from '$app/server';
import { ADDRESS_HEADER, APP_NAME, BETTER_AUTH_SECRET, ORIGIN } from '$app/env/private';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { authDatabase, signup } from '../data/index.ts';
import { sendEmail } from '../email/index.ts';
import { signinCodeEmail } from '../email/templates.ts';
import { checkLimit } from '../rate-limit.ts';
import { CODE_MINUTES, createAuth } from './create.ts';
import { createSignupStarter } from './signup.ts';

/** The app's Better Auth instance. Routes: /api/v1/auth/* (see create.ts HTTP_PATHS). */
export const auth = createAuth({
	database: authDatabase,
	secret: BETTER_AUTH_SECRET,
	origin: ORIGIN,
	appName: APP_NAME,
	async sendCode(email, code) {
		await sendEmail({
			kind: 'signin_code',
			priority: 0,
			to: email,
			...signinCodeEmail({ appName: APP_NAME, code, minutes: CODE_MINUTES }),
			wipeAt: new Date(Date.now() + CODE_MINUTES * 60_000)
		});
	},
	mayReceiveCode: (email) => signup.mayReceiveCode(email),
	takeInvite: (email) => signup.takeInvite(email),
	onUserCreated: (user) => signup.photographerForUser(user.id, user.email),
	checkLimit,
	// adapter-node works out the visitor's IP from ADDRESS_HEADER and XFF_DEPTH.
	clientIp: () => getRequestEvent().getClientAddress(),
	ipHeader: ADDRESS_HEADER?.toLowerCase(),
	extraPlugins: [sveltekitCookies(getRequestEvent)]
});

/** Sign-up step 1: see signup.ts. */
export const startSignup = createSignupStarter({ signup, auth, checkLimit });
