import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { todayIn } from "@/server/dates";
import { NotFoundError } from "@/server/errors";
import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { canSeePurchasing, getPurchaseOrder, type PurchaseOrder } from "@/server/purchasing";
import { ReceivePurchaseOrderForm } from "../../purchase-order-form";

export default async function ReceivePurchaseOrderPage({ params }: PageProps<"/purchasing/[id]/receive">) {
  const ctx = await requirePageContext();
  if (!canSeePurchasing(ctx.role)) return <p>You don&apos;t have access to purchasing.</p>;
  const { id } = await params;
  let order: PurchaseOrder;
  try {
    order = await getPurchaseOrder(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  return (
    <>
      <p>
        <Link href="/purchasing" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Purchasing
        </Link>
      </p>
      <h1>Receive Purchase Order</h1>
      <ReceivePurchaseOrderForm order={order} today={todayIn((await getOrganization(ctx)).timezone)} />
    </>
  );
}
