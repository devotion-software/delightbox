import { fail } from '@sveltejs/kit';
import { auth } from '#lib/server/auth/index.ts';
import { deviceName } from '#lib/device-name.ts';
import type { Actions, PageServerLoad } from './$types';

// Sessions are listed and ended here on the server, so other devices' session tokens never
// reach the page. Passkeys are added in the browser (WebAuthn), renamed and deleted here.

export const load: PageServerLoad = async ({ request }) => {
	const headers = request.headers;
	const [current, sessions, passkeys] = await Promise.all([
		auth.api.getSession({ headers }),
		auth.api.listSessions({ headers }),
		auth.api.listPasskeys({ headers })
	]);
	return {
		devices: sessions
			.map((s) => ({
				id: s.id,
				name: deviceName(s.userAgent),
				signedInAt: s.createdAt,
				lastActiveAt: s.updatedAt,
				current: s.id === current?.session.id
			}))
			.sort((a, b) => Number(b.current) - Number(a.current) || +b.lastActiveAt - +a.lastActiveAt),
		passkeys: passkeys.map((p) => ({
			id: p.id,
			name: p.name || 'Passkey',
			createdAt: p.createdAt,
			synced: p.backedUp
		}))
	};
};

const field = (form: FormData, name: string) => {
	const value = form.get(name);
	return typeof value === 'string' ? value.trim() : '';
};

export const actions: Actions = {
	renamePasskey: async ({ request }) => {
		const form = await request.formData();
		const name = field(form, 'name');
		if (!name || name.length > 100) {
			return fail(400, { passkeyError: 'Use a name of 1 to 100 characters.' });
		}
		await auth.api.updatePasskey({
			headers: request.headers,
			body: { id: field(form, 'id'), name }
		});
		return { passkeyNotice: 'Passkey renamed.' };
	},

	deletePasskey: async ({ request }) => {
		const form = await request.formData();
		await auth.api.deletePasskey({ headers: request.headers, body: { id: field(form, 'id') } });
		return {
			passkeyNotice: 'Passkey removed. Remove it from the device too, in its passwords settings.'
		};
	},

	signOutDevice: async ({ request }) => {
		const form = await request.formData();
		const id = field(form, 'id');
		const sessions = await auth.api.listSessions({ headers: request.headers });
		const target = sessions.find((s) => s.id === id); // only this user's own sessions
		if (target) {
			await auth.api.revokeSession({ headers: request.headers, body: { token: target.token } });
		}
		return { deviceNotice: 'Signed out of that device.' };
	},

	signOutOthers: async ({ request }) => {
		await auth.api.revokeOtherSessions({ headers: request.headers });
		return { deviceNotice: 'Signed out of every other device.' };
	}
};
