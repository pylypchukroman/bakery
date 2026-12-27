import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { todayIn } from "@/server/dates";
import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { canSeePurchasing, listSuppliers } from "@/server/purchasing";
import { listStockItems } from "@/server/stock";
import { param } from "../../orders/dates";
import { PurchaseOrderForm, SupplierPicker } from "../purchase-order-form";

/** Received now: step 1 picks the Supplier; step 2 enters what came and the date it came. */
export default async function ReceivedNowPage({ searchParams }: PageProps<"/purchasing/received-now">) {
  const ctx = await requirePageContext();
  if (!canSeePurchasing(ctx.role)) return <p>You don&apos;t have access to purchasing.</p>;

  const query = await searchParams;
  const suppliers = (await listSuppliers(ctx)).filter((s) => s.active);
  const supplier = suppliers.find((s) => s.id === param(query.supplierId));

  return (
    <>
      <p>
        <Link href="/purchasing" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Purchasing
        </Link>
      </p>
      <h1>Received now</h1>
      <p className="text-muted-foreground">An unplanned delivery, saved as a Purchase Order already received.</p>
      <SupplierPicker suppliers={suppliers} selectedId={supplier?.id} />
      {supplier && (
        <PurchaseOrderForm
          supplier={supplier}
          expectedDeliveryDate=""
          lines={[]}
          stockItems={(await listStockItems(ctx)).filter((item) => item.active)}
          receivedNow={{ today: todayIn((await getOrganization(ctx)).timezone) }}
        />
      )}
    </>
  );
}
