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
        <strong>{organization.name}</strong>
        <span>{ctx.role}</span>
        <form action={signOutAction} style={{ marginLeft: "auto" }}>
          <button type="submit">Sign out</button>
        </form>
      </header>
      <main style={{ padding: "1rem" }}>{children}</main>
    </>
  );
}
