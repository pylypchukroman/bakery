import Link from "next/link";
import { redirect } from "next/navigation";
import { listCustomers } from "@/server/catalog";
import { getOrganization } from "@/server/organizations";
import { findOrder } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { addDays, param, todayIn } from "../dates";
import { OrderForm } from "../order-form";
import { productOptions } from "../products";

/**
 * Step 1 picks the Customer and Delivery Date. If that Customer already has an
 * Order that day, it opens for editing instead: there is never a second one.
 */
export default async function NewOrderPage({ searchParams }: PageProps<"/orders/new">) {
  const ctx = await requirePageContext();
  if (ctx.role === "baker") return <p>You don&apos;t have access to Orders.</p>;

  const query = await searchParams;
  const customers = (await listCustomers(ctx)).filter((c) => c.active);
  const customer = customers.find((c) => c.id === param(query.customerId));
  const deliveryDate = param(query.deliveryDate);

  if (customer && deliveryDate) {
    const existing = await findOrder(ctx, { customerId: customer.id, deliveryDate });
    if (existing) redirect(`/orders/${existing.id}/edit`);
  }

  const tomorrow = addDays(todayIn((await getOrganization(ctx)).timezone), 1);
  return (
    <>
      <p>
        <Link href="/orders">← Orders</Link>
      </p>
      <h1>New Order</h1>
      <form style={{ display: "flex", gap: "1rem", alignItems: "end", marginBottom: "1rem" }}>
        <label>
          Customer{" "}
          <select name="customerId" defaultValue={customer?.id ?? ""} required>
            <option value="" disabled>
              Choose…
            </option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Delivery Date <input type="date" name="deliveryDate" defaultValue={deliveryDate ?? tomorrow} required />
        </label>
        <button type="submit">Continue</button>
      </form>
      {customer && deliveryDate && (
        <OrderForm
          customer={customer}
          deliveryDate={deliveryDate}
          source="phone"
          orderRef={null}
          lines={[]}
          products={await productOptions(ctx)}
        />
      )}
    </>
  );
}
