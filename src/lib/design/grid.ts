// Photo layouts from stored photo sizes, so nothing waits for images to load. No cropping in
// either masonry layout (docs/SPEC.md).

type Size = { width: number; height: number };

/** Fewer columns on small screens: at most 2 under 600 px wide, 3 under 900 px. */
export function columnsFor(columns: number, width: number): number {
	if (width < 600) return Math.min(columns, 2);
	if (width < 900) return Math.min(columns, 3);
	return columns;
}

/** A lower row height for masonry rows on small screens. */
export function rowHeightFor(photoHeight: number, width: number): number {
	return width < 600 ? Math.max(100, Math.round(photoHeight * 0.6)) : photoHeight;
}

/**
 * Masonry columns: each photo goes into the shortest column so far (the leftmost on a tie),
 * so the order reads roughly left to right. Heights are in column widths; `gap` is relative to
 * the column width too. Returns the photo indexes in each column.
 */
export function masonryColumns(photos: Size[], columns: number, gap = 0): number[][] {
	const cols = Array.from({ length: Math.max(1, columns) }, () => ({
		height: 0,
		items: [] as number[]
	}));
	photos.forEach((p, i) => {
		const shortest = cols.reduce((best, c) => (c.height < best.height - 1e-9 ? c : best));
		shortest.items.push(i);
		shortest.height += p.height / p.width + gap;
	});
	return cols.map((c) => c.items);
}

export type Row = { items: number[]; height: number };

/**
 * Justified rows: equal heights within a row, natural widths, each full row exactly as wide
 * as the container. A row fills until it would be no taller than `target`; the last row keeps
 * `target` and is not stretched.
 */
export function justifiedRows(photos: Size[], width: number, target: number, gap: number): Row[] {
	const rows: Row[] = [];
	let items: number[] = [];
	let ratios = 0;
	photos.forEach((p, i) => {
		items.push(i);
		ratios += p.width / p.height;
		const height = (width - gap * (items.length - 1)) / ratios;
		if (height <= target) {
			rows.push({ items, height });
			items = [];
			ratios = 0;
		}
	});
	if (items.length) {
		const height = (width - gap * (items.length - 1)) / ratios;
		rows.push({ items, height: Math.min(target, height) });
	}
	return rows;
}
