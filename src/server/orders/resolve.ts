import { eq } from "drizzle-orm";
import { nameKey } from "../catalog/names";
import { customer, product } from "../db/schema";
import type { RequestContext } from "../request-context";
import type { Tx } from "./write";

export type Resolved = { id: string; name: string; active: boolean };

/** Looks up Order Sheet names in the caller's catalog, ignoring case and surrounding spaces. */
export type NameResolver = {
  customer(name: string): Resolved | undefined;
  product(name: string): Resolved | undefined;
};

/**
 * Loads the caller's Customers and Products once, for resolving every name in
 * one Order Sheet. (Aliases for matched names plug in here, see #9.)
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
  const index = (rows: (Resolved & { nameKey: string })[]) =>
    new Map(rows.map(({ nameKey: key, ...r }) => [key, r]));
  const byCustomer = index(customers);
  const byProduct = index(products);
  return {
    customer: (name) => byCustomer.get(nameKey(name)),
    product: (name) => byProduct.get(nameKey(name)),
  };
}
