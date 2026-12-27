import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { requirePageContext } from "@/server/page-context";
import { canSeePurchasing, getPurchaseList, listSuppliers, nextDeliveryToOrderFor } from "@/server/purchasing";
import { listStockItems } from "@/server/stock";
import { param } from "../../orders/dates";
import { PurchaseOrderForm, SupplierPicker } from "../purchase-order-form";

/**
 * Step 1 picks the Supplier; step 2 enters the lines, with the expected delivery date set to the
 * Supplier's next delivery that can still be ordered for. From the Purchase List (?from=list), the
 * lines start as that Supplier's group and the date as its D1; both can be changed before saving.
 */
export default async function NewPurchaseOrderPage({ searchParams }: PageProps<"/purchasing/new">) {
  const ctx = await requirePageContext();
  if (!canSeePurchasing(ctx.role)) return <p>You don&apos;t have access to purchasing.</p>;

  const query = await searchParams;
  const suppliers = (await listSuppliers(ctx)).filter((s) => s.active);
  const supplier = suppliers.find((s) => s.id === param(query.supplierId));

  const fromList =
    supplier && param(query.from) === "list"
      ? (await getPurchaseList(ctx, new Date())).suppliers.find((group) => group.supplierId === supplier.id)
      : undefined;

  return (
    <>
      <p>
        <Link href="/purchasing" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Purchasing
        </Link>
      </p>
      <h1>New Purchase Order</h1>
      <SupplierPicker suppliers={suppliers} selectedId={supplier?.id} />
      {supplier && (
        <PurchaseOrderForm
          supplier={supplier}
          expectedDeliveryDate={fromList?.d1 ?? (await nextDeliveryToOrderFor(ctx, supplier.id)) ?? ""}
          lines={fromList?.lines.map((line) => ({ stockItemId: line.stockItemId, quantity: line.quantity })) ?? []}
          stockItems={(await listStockItems(ctx)).filter((item) => item.active)}
        />
      )}
    </>
  );
}
