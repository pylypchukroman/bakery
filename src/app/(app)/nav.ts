import type { Role } from "@/server/organizations/roles";

export type NavItem = { href: string; label: string };

/** The header's pages for a role: Settings for org_admin only; every role sees Production and Stock; bakers see none of the office pages (Products, Customers, Orders, Preps, Purchasing, Suppliers). */
export function navItemsFor(role: Role): NavItem[] {
  return [
    { href: "/", label: "Home" },
    { href: "/production", label: "Production" },
    ...(role === "baker"
      ? []
      : [
          { href: "/products", label: "Products" },
          { href: "/customers", label: "Customers" },
          { href: "/orders", label: "Orders" },
          { href: "/preps", label: "Preps" },
        ]),
    { href: "/stock", label: "Stock" },
    ...(role === "baker"
      ? []
      : [
          { href: "/purchasing", label: "Purchasing" },
          { href: "/suppliers", label: "Suppliers" },
        ]),
    ...(role === "org_admin" ? [{ href: "/settings", label: "Settings" }] : []),
  ];
}

/** Whether the item for `href` is the current page: Home only on "/", a section also on its sub-pages. */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
