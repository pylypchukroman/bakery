import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getPurchaseOrder, type PurchaseOrder } from "@/server/purchasing";
import { listStockItems } from "@/server/stock";
import { DeletePurchaseOrderButton, PurchaseOrderForm } from "../../purchase-order-form";

export default async function EditPurchaseOrderPage({ params }: PageProps<"/purchasing/[id]/edit">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let order: PurchaseOrder;
  try {
    order = await getPurchaseOrder(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to purchasing.</p>;
    throw error;
  }
  const stockItems = (await listStockItems(ctx)).filter((item) => item.active);

  return (
    <>
      <p>
        <Link href="/purchasing" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Purchasing
        </Link>
      </p>
      <h1>Edit Purchase Order</h1>
      <PurchaseOrderForm
        id={order.id}
        supplier={{ id: order.supplierId, name: order.supplierName }}
        expectedDeliveryDate={order.expectedDeliveryDate}
        lines={order.lines}
        stockItems={stockItems}
      />
      <div>
        <DeletePurchaseOrderButton id={order.id} />
      </div>
    </>
  );
}
