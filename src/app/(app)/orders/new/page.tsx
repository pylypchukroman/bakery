import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { listCustomers } from "@/server/catalog";
import { getOrganization } from "@/server/organizations";
import { findOrder } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { todayIn } from "@/server/dates";
import { addDays, param } from "../dates";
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
        <Link href="/orders" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Orders
        </Link>
      </p>
      <h1>New Order</h1>
      <form className="flex flex-wrap items-end gap-3">
        <Field label="Customer">
          <NativeSelect name="customerId" defaultValue={customer?.id ?? ""} required>
            <NativeSelectOption value="" disabled>
              Choose…
            </NativeSelectOption>
            {customers.map((c) => (
              <NativeSelectOption key={c.id} value={c.id}>
                {c.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Delivery Date">
          <Input type="date" name="deliveryDate" defaultValue={deliveryDate ?? tomorrow} required className="w-auto" />
        </Field>
        <Button type="submit" variant="secondary">
          Continue
        </Button>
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
