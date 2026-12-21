import Link from "next/link";
import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { AppNav } from "./app-nav";
import { navItemsFor } from "./nav";
import { UserMenu } from "./user-menu";

// Every page in this group needs a signed-in user with a Membership.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await requirePageContext();
  const organization = await getOrganization(ctx);
  return (
    <>
      <header data-print="hide" className="sticky top-0 z-40 border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
          <Link href="/" className="font-semibold text-foreground no-underline hover:no-underline">
            {organization.name}
          </Link>
          <div className="order-last w-full min-w-0 md:order-none md:w-auto md:flex-1">
            <AppNav items={navItemsFor(ctx.role)} />
          </div>
          <div className="ml-auto md:ml-0">
            <UserMenu role={ctx.role} />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6">{children}</main>
    </>
  );
}
