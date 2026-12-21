import Link from "next/link";
import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { signOutAction } from "../sign-in/actions";

// Every page in this group needs a signed-in user with a Membership.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await requirePageContext();
  const organization = await getOrganization(ctx);
  return (
    <>
      <header style={{ display: "flex", gap: "1rem", alignItems: "center", padding: "1rem" }}>
        <Link href="/">
          <strong>{organization.name}</strong>
        </Link>
        {ctx.role === "org_admin" && <Link href="/settings">Settings</Link>}
        <span>{ctx.role}</span>
        <nav style={{ display: "flex", gap: "1rem" }}>
          <Link href="/">Home</Link>
          {ctx.role !== "baker" && <Link href="/products">Products</Link>}
          {ctx.role !== "baker" && <Link href="/customers">Customers</Link>}
          {ctx.role !== "baker" && <Link href="/orders">Orders</Link>}
        </nav>
        <form action={signOutAction} style={{ marginLeft: "auto" }}>
          <button type="submit">Sign out</button>
        </form>
      </header>
      <main style={{ padding: "1rem" }}>{children}</main>
    </>
  );
}
