import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getStockCount, listStockItems } from "@/server/stock";
import { DeleteStockCountForm, StockCountForm } from "../count-form";
import { countFormRows } from "../rows";

export default async function StockCountPage({ params }: PageProps<"/stock/count/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let count;
  try {
    count = await getStockCount(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Stock Counts.</p>;
    throw error;
  }
  const rows = countFormRows(await listStockItems(ctx), count.lines);

  return (
    <>
      <p>
        <Link href="/stock/count" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Stock Counts
        </Link>
      </p>
      <h1>Stock Count of {count.date}</h1>
      <StockCountForm id={count.id} date={count.date} rows={rows} />
      <DeleteStockCountForm id={count.id} />
    </>
  );
}
