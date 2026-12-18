import { monitor } from '#lib/server/monitor.ts';
import type { RequestHandler } from './$types';

// Coolify's health check and the admin monitor (src/lib/server/monitor.ts).
export const GET: RequestHandler = ({ request }) => monitor.handler(request);
