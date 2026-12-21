import type { Role } from "@/server/organizations/roles";

export type NavItem = { href: string; label: string };

/** The header's pages for a role: Settings for org_admin only; bakers see none of the office pages. */
export function navItemsFor(role: Role): NavItem[] {
  return [
    { href: "/", label: "Home" },
    ...(role === "baker"
      ? []
      : [
          { href: "/products", label: "Products" },
          { href: "/customers", label: "Customers" },
          { href: "/orders", label: "Orders" },
        ]),
    ...(role === "org_admin" ? [{ href: "/settings", label: "Settings" }] : []),
  ];
}

/** Whether the item for `href` is the current page: Home only on "/", a section also on its sub-pages. */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
