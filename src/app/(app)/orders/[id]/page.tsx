import Link from "next/link";
import { notFound } from "next/navigation";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { getOrganization } from "@/server/organizations";
import { getOrder } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { SOURCE_LABELS } from "../dates";
import { DeleteOrderButton } from "../order-form";

export default async function OrderPage({ params }: PageProps<"/orders/[id]">) {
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
  const { timezone } = await getOrganization(ctx);
  const at = new Intl.DateTimeFormat("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <p>
        <Link href={`/orders?from=${order.deliveryDate}&to=${order.deliveryDate}`}>← Orders</Link>
      </p>
      <h1>
        {order.customer.name}, {order.deliveryDate}
      </h1>
      <dl>
        <dt>Source</dt>
        <dd>{SOURCE_LABELS[order.source]}</dd>
        <dt>Order Ref</dt>
        <dd>{order.orderRef ?? "—"}</dd>
      </dl>
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Quantity</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((line) => (
            <tr key={line.productId}>
              <td>{line.productName}</td>
              <td style={{ textAlign: "right" }}>{line.quantity}</td>
              <td>{line.notes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ display: "flex", gap: "1rem" }}>
        <Link href={`/orders/${order.id}/edit`}>Edit</Link>
        <DeleteOrderButton id={order.id} />
      </p>

      <h2>History</h2>
      <ul>
        {order.history.map((change, i) => (
          <li key={i}>
            {at.format(change.at)}: {change.action} {change.via === "manual" ? "by hand" : "by import"}
            {change.user && ` by ${change.user.name}`}
          </li>
        ))}
      </ul>
    </>
  );
}
