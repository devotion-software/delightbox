// How many album zips stream at once (step 18). Each one holds a connection to storage and
// another to the client for minutes, so this container's bandwidth is the real limit. Counted
// in memory, per container: two overlapping containers during a deploy allow twice as many.

export function createZipSlots(perIp: number, total: number) {
	const byIp = new Map<string, number>();
	let inUse = 0;

	return {
		/** A slot for one zip, and the function that frees it (safe to call twice); or null. */
		take(ip: string) {
			const mine = byIp.get(ip) ?? 0;
			if (mine >= perIp || inUse >= total) return null;
			byIp.set(ip, mine + 1);
			inUse++;
			let freed = false;
			return () => {
				if (freed) return;
				freed = true;
				inUse--;
				const left = (byIp.get(ip) ?? 1) - 1;
				if (left > 0) byIp.set(ip, left);
				else byIp.delete(ip);
			};
		},
		get inUse() {
			return inUse;
		}
	};
}
