import type { PhotographerData } from './data/index.ts';
import { inviteLinkPath } from './gallery-access.ts';

/** An album's access settings for its photographer, plus any secret made just now (shown once). */
export async function accessView(
	data: PhotographerData,
	albumId: string,
	origin: string,
	made: { pin?: string; inviteToken?: string } = {}
) {
	const a = await data.access.get(albumId);
	return {
		access: {
			mode: a.mode,
			pinSet: a.pinSet,
			passwordSet: a.passwordSet,
			inviteLinkEnabled: a.inviteLinkEnabled,
			invites: a.invites.map((i) => ({
				id: i.id,
				email: i.email,
				createdAt: i.createdAt.toISOString()
			}))
		},
		...(made.pin ? { pin: made.pin } : {}),
		...(made.inviteToken ? { inviteLink: origin + inviteLinkPath(made.inviteToken) } : {})
	};
}

export type AccessView = Awaited<ReturnType<typeof accessView>>;
