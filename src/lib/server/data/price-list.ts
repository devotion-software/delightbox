import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Context } from './context.ts';
import { NotFoundError, parseInput } from './errors.ts';
import { priceListInput, type PriceList, type PriceListInput } from '../../price-list.ts';
import { photographer, printProduct, printSize } from './schema.ts';

// The print price list (step 31). Read and changed by one photographer
// (forPhotographer(id).priceList); clients see it through the gallery, which reads it with the
// album's own photographer ID.

export function priceListFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** Products and sizes in order, and the postage. */
		async get(): Promise<PriceList> {
			const [[me], products, sizes] = await Promise.all([
				db
					.select({ postagePence: photographer.postagePence })
					.from(photographer)
					.where(eq(photographer.id, photographerId)),
				db
					.select({ id: printProduct.id, name: printProduct.name })
					.from(printProduct)
					.where(eq(printProduct.photographerId, photographerId))
					.orderBy(asc(printProduct.position), asc(printProduct.id)),
				db
					.select({
						id: printSize.id,
						productId: printSize.productId,
						label: printSize.label,
						unit: printSize.unit,
						widthTenths: printSize.widthTenths,
						heightTenths: printSize.heightTenths,
						pricePence: printSize.pricePence
					})
					.from(printSize)
					.where(eq(printSize.photographerId, photographerId))
					.orderBy(asc(printSize.position), asc(printSize.id))
			]);
			if (!me) throw new NotFoundError('Photographer');
			return {
				postagePence: me.postagePence,
				products: products.map((p) => ({
					...p,
					sizes: sizes
						.filter((s) => s.productId === p.id)
						.map((s) => ({
							id: s.id,
							label: s.label,
							unit: s.unit,
							widthTenths: s.widthTenths,
							heightTenths: s.heightTenths,
							pricePence: s.pricePence
						}))
				}))
			};
		},

		/**
		 * Saves the whole list in the order given, in one transaction. Items with an ID are
		 * changed, items without one are added, and anything left out is deleted. An ID that is
		 * not this photographer's (or a size moved to another product) is refused as not found.
		 */
		async replace(input: PriceListInput): Promise<PriceList> {
			const list = parseInput(priceListInput, input);
			await db.transaction(async (tx) => {
				const mineProducts = eq(printProduct.photographerId, photographerId);
				const mineSizes = eq(printSize.photographerId, photographerId);
				// The photographer's row is locked first, so two saves at once take turns even when
				// the list is empty.
				await tx
					.select({ id: photographer.id })
					.from(photographer)
					.where(eq(photographer.id, photographerId))
					.for('update');
				const products = await tx
					.select({ id: printProduct.id })
					.from(printProduct)
					.where(mineProducts);
				const sizes = await tx
					.select({ id: printSize.id, productId: printSize.productId })
					.from(printSize)
					.where(mineSizes);
				const productIds = new Set(products.map((p) => p.id));
				const sizeProduct = new Map(sizes.map((s) => [s.id, s.productId]));
				const keptProducts = new Set<string>();
				const keptSizes = new Set<string>();

				for (const [pi, p] of list.products.entries()) {
					let productId = p.id;
					if (productId !== undefined) {
						if (!productIds.has(productId) || keptProducts.has(productId))
							throw new NotFoundError('Product');
						await tx
							.update(printProduct)
							.set({ name: p.name, position: pi })
							.where(and(mineProducts, eq(printProduct.id, productId)));
					} else {
						const [row] = await tx
							.insert(printProduct)
							.values({ photographerId, name: p.name, position: pi })
							.$returningId();
						productId = row.id;
					}
					keptProducts.add(productId);
					for (const [si, s] of p.sizes.entries()) {
						const values = {
							label: s.label,
							unit: s.unit,
							widthTenths: s.widthTenths,
							heightTenths: s.heightTenths,
							pricePence: s.pricePence,
							position: si
						};
						if (s.id !== undefined) {
							if (sizeProduct.get(s.id) !== productId || keptSizes.has(s.id))
								throw new NotFoundError('Size');
							keptSizes.add(s.id);
							await tx
								.update(printSize)
								.set(values)
								.where(and(mineSizes, eq(printSize.id, s.id)));
						} else {
							await tx.insert(printSize).values({ photographerId, productId, ...values });
						}
					}
				}

				const goneSizes = [...sizeProduct.keys()].filter((id) => !keptSizes.has(id));
				if (goneSizes.length)
					await tx.delete(printSize).where(and(mineSizes, inArray(printSize.id, goneSizes)));
				const goneProducts = [...productIds].filter((id) => !keptProducts.has(id));
				if (goneProducts.length)
					await tx
						.delete(printProduct)
						.where(and(mineProducts, inArray(printProduct.id, goneProducts)));
				await tx
					.update(photographer)
					.set({ postagePence: list.postagePence })
					.where(eq(photographer.id, photographerId));
			});
			return this.get();
		}
	};
}
