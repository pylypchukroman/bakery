import Link from "next/link";
import { listCustomers } from "@/server/catalog";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { getOrganization } from "@/server/organizations";
import { listOrders, orderedTotals } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { addDays, param, SOURCE_LABELS, todayIn } from "./dates";

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const ctx = await requirePageContext();
  if (ctx.role === "baker") return <p>You don&apos;t have access to Orders.</p>;

  const query = await searchParams;
  const today = todayIn((await getOrganization(ctx)).timezone);
  const from = param(query.from) ?? today;
  const to = param(query.to) ?? addDays(from, 6);
  const customerId = param(query.customerId);

  let orders, totals;
  try {
    [orders, totals] = await Promise.all([
      listOrders(ctx, { from, to, customerId }),
      orderedTotals(ctx, { from, to }),
    ]);
  } catch (error) {
    if (error instanceof ValidationError) return <p role="alert">{error.message}</p>;
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Orders.</p>;
    throw error;
  }
  const customers = await listCustomers(ctx);

  const dates = [...new Set(totals.map((t) => t.deliveryDate))];
  const products = [...new Map(totals.map((t) => [t.productId, t.productName])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const quantity = new Map(totals.map((t) => [`${t.deliveryDate}|${t.productId}`, t.quantity]));

  return (
    <>
      <h1>Orders</h1>
      <p>
        <Link href="/orders/new">New Order</Link> · <Link href="/orders/import">Import an Order Sheet</Link>
      </p>

      <form style={{ display: "flex", gap: "1rem", alignItems: "end", marginBottom: "1rem" }}>
        <label>
          From <input type="date" name="from" defaultValue={from} required />
        </label>
        <label>
          To <input type="date" name="to" defaultValue={to} required />
        </label>
        <label>
          Customer{" "}
          <select name="customerId" defaultValue={customerId ?? ""}>
            <option value="">All Customers</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {!c.active && " (inactive)"}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Show</button>
      </form>

      <h2>Ordered totals</h2>
      <p>Quantity per Product per Delivery Date, across all Customers and Sources.</p>
      {totals.length === 0 ? (
        <p>No Orders in this range.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Product</th>
              {dates.map((d) => (
                <th key={d}>{d}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {products.map(([id, name]) => (
              <tr key={id}>
                <td>{name}</td>
                {dates.map((d) => (
                  <td key={d} style={{ textAlign: "right" }}>
                    {quantity.get(`${d}|${id}`) ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Orders</h2>
      {orders.length === 0 ? (
        <p>No Orders in this range.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Delivery Date</th>
              <th>Customer</th>
              <th>Source</th>
              <th>Order Ref</th>
              <th>Lines</th>
              <th>Total</th>
              <th>Last changed</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>
                  <Link href={`/orders/${o.id}`}>{o.deliveryDate}</Link>
                </td>
                <td>{o.customer.name}</td>
                <td>{SOURCE_LABELS[o.source]}</td>
                <td>{o.orderRef}</td>
                <td style={{ textAlign: "right" }}>{o.lineCount}</td>
                <td style={{ textAlign: "right" }}>{o.totalQuantity}</td>
                <td>{o.lastChangedVia === "manual" ? "by hand" : "by import"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
