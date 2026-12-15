import { APP_NAME } from '$app/env/private';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = () => ({ appName: APP_NAME });
