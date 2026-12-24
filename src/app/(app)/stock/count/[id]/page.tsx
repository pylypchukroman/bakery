import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getStockCount, listStockItems } from "@/server/stock";
import { DeleteStockCountForm, StockCountForm } from "../count-form";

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
  // Every active Stock Item, plus inactive ones this count already holds.
  const counted = new Map(count.lines.map((line) => [line.stockItemId, line.quantity]));
  const rows = (await listStockItems(ctx))
    .filter((item) => item.active || counted.has(item.id))
    .map((item) => ({ stockItemId: item.id, name: item.name, unit: item.unit, quantity: counted.get(item.id) ?? "" }));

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
