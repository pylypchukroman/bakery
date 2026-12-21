import { listProducts } from "@/server/catalog";
import type { RequestContext } from "@/server/request-context";

/** Products the Order form offers: active ones, plus any already on the Order (so they still show). */
export async function productOptions(ctx: RequestContext, onOrder: string[] = []) {
  const products = await listProducts(ctx);
  return products
    .filter((p) => p.active || onOrder.includes(p.id))
    .map((p) => ({ id: p.id, name: p.active ? p.name : `${p.name} (inactive)` }));
}
