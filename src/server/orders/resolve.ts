import { eq } from "drizzle-orm";
import { nameKey } from "../catalog/names";
import { customer, customerAlias, product, productAlias } from "../db/schema";
import type { RequestContext } from "../request-context";
import type { Tx } from "../db/client";

/** The Customer or Product an Order Sheet name stands for. */
export type CatalogMatch = { id: string; name: string; active: boolean };

/** Looks up Order Sheet names in the caller's catalog, ignoring case and surrounding spaces. */
export type NameResolver = {
  customer(name: string): CatalogMatch | undefined;
  product(name: string): CatalogMatch | undefined;
};

/**
 * Loads the caller's Customers and Products, and the names matched to them
 * (aliases), once, for resolving every name in one Order Sheet. A record's own
 * name and its aliases never share a key, so the order of lookup doesn't matter.
 */
export async function loadNameResolver(db: Tx, ctx: RequestContext): Promise<NameResolver> {
  const columns = { id: customer.id, name: customer.name, nameKey: customer.nameKey, active: customer.active };
  const [customers, products] = await Promise.all([
    db.select(columns).from(customer).where(eq(customer.organizationId, ctx.organizationId)),
    db
      .select({ id: product.id, name: product.name, nameKey: product.nameKey, active: product.active })
      .from(product)
      .where(eq(product.organizationId, ctx.organizationId)),
  ]);
  const [customerAliases, productAliases] = await Promise.all([
    db
      .select({ nameKey: customerAlias.nameKey, ownerId: customerAlias.customerId })
      .from(customerAlias)
      .where(eq(customerAlias.organizationId, ctx.organizationId)),
    db
      .select({ nameKey: productAlias.nameKey, ownerId: productAlias.productId })
      .from(productAlias)
      .where(eq(productAlias.organizationId, ctx.organizationId)),
  ]);
  const index = (rows: (CatalogMatch & { nameKey: string })[], aliases: { nameKey: string; ownerId: string }[]) => {
    const records = rows.map(({ nameKey: key, ...r }) => [key, r] as const);
    const byKey = new Map(records);
    const byId = new Map(records.map(([, r]) => [r.id, r]));
    for (const a of aliases) {
      const owner = byId.get(a.ownerId);
      if (owner) byKey.set(a.nameKey, owner);
    }
    return byKey;
  };
  const byCustomer = index(customers, customerAliases);
  const byProduct = index(products, productAliases);
  return {
    customer: (name) => byCustomer.get(nameKey(name)),
    product: (name) => byProduct.get(nameKey(name)),
  };
}
