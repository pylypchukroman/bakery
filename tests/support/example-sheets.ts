import { readFileSync } from "node:fs";
import { createCustomer, createProduct } from "../../src/server/catalog";
import { createOrganizationWithAdmin } from "../../src/server/organizations";
import type { RequestContext } from "../../src/server/request-context";

/** The Customers in data/examples/orders-example.xlsx. */
export const EXAMPLE_CUSTOMERS = [
  "Fernwood Café",
  "Little Lantern Espresso",
  "Copperleaf Hotel",
  "Saltbush Deli",
  "Northgate Grocer",
  "Juniper & Oak Café",
  "Bluegum Kitchen",
  "Pebble Point Kiosk",
];

/** The Products in data/examples/orders-example.xlsx. */
export const EXAMPLE_PRODUCTS = [
  "Sourdough Loaf",
  "Seeded Rye",
  "Baguette",
  "Ciabatta",
  "Focaccia",
  "Croissant",
  "Pain au Chocolat",
  "Almond Croissant",
  "Cinnamon Scroll",
  "Brioche Bun",
];

/** A committed example workbook from data/examples/, as an upload. */
export function exampleSheet(fileName: string) {
  return { bytes: readFileSync(new URL(`../../data/examples/${fileName}`, import.meta.url)), fileName };
}

/** A new Organization and a context for each role. */
export async function newBakery(slug: string) {
  const ids = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: `Admin ${slug}`, email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  const admin: RequestContext = { ...ids, role: "org_admin" };
  const production: RequestContext = { ...ids, role: "production" };
  const baker: RequestContext = { ...ids, role: "baker" };
  return { admin, production, baker };
}

/** A new Organization with the example workbook's 8 Customers and 10 Products, set up through the catalog. */
export async function exampleBakery(slug = "bakery-a") {
  const b = await newBakery(slug);
  for (const name of EXAMPLE_CUSTOMERS) await createCustomer(b.admin, { name });
  for (const name of EXAMPLE_PRODUCTS) await createProduct(b.admin, { name });
  return b;
}
