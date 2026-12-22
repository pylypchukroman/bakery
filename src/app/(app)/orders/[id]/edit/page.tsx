import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { getOrder } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { OrderForm } from "../../order-form";
import { productOptions } from "../../products";

export default async function EditOrderPage({ params }: PageProps<"/orders/[id]/edit">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let order;
  try {
    order = await getOrder(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Orders.</p>;
    throw error;
  }
  const products = await productOptions(
    ctx,
    order.lines.map((l) => l.productId),
  );

  return (
    <>
      <p>
        <Link href={`/orders/${order.id}`} className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Back to the Order
        </Link>
      </p>
      <h1>Edit Order</h1>
      <OrderForm
        customer={order.customer}
        deliveryDate={order.deliveryDate}
        source={order.source}
        orderRef={order.orderRef}
        lines={order.lines}
        products={products}
      />
    </>
  );
}
