import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveBadge } from "@/components/active-badge";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getDough } from "@/server/recipes";

/** A Dough's own page. The Recipe comes in a later ticket; for now it shows the name and yield. */
export default async function DoughPage({ params }: PageProps<"/doughs/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let dough;
  try {
    dough = await getDough(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Doughs.</p>;
    throw error;
  }

  return (
    <>
      <p>
        <Link href="/doughs" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Doughs
        </Link>
      </p>
      <h1>{dough.name}</h1>
      <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-muted-foreground">Batch yields</dt>
        <dd className="tabular-nums">{dough.yieldKg} kg</dd>
        <dt className="text-muted-foreground">Status</dt>
        <dd>
          <ActiveBadge active={dough.active} />
        </dd>
      </dl>
    </>
  );
}
