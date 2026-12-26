import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { requirePageContext } from "@/server/page-context";
import { listSuppliers, nextDeliveryToOrderFor } from "@/server/purchasing";
import { listStockItems } from "@/server/stock";
import { param } from "../../orders/dates";
import { PurchaseOrderForm } from "../purchase-order-form";

/**
 * Step 1 picks the Supplier; step 2 enters the lines, with the expected delivery date set to the
 * Supplier's next delivery that can still be ordered for.
 */
export default async function NewPurchaseOrderPage({ searchParams }: PageProps<"/purchasing/new">) {
  const ctx = await requirePageContext();
  if (ctx.role === "baker") return <p>You don&apos;t have access to purchasing.</p>;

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
      <h1>New Purchase Order</h1>
      {suppliers.length === 0 ? (
        <p className="text-muted-foreground">There are no active Suppliers yet.</p>
      ) : (
        <form className="flex flex-wrap items-end gap-3">
          <Field label="Supplier">
            <NativeSelect name="supplierId" defaultValue={supplier?.id ?? ""} required>
              <NativeSelectOption value="" disabled>
                Choose…
              </NativeSelectOption>
              {suppliers.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>
                  {s.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Button type="submit" variant="secondary">
            Continue
          </Button>
        </form>
      )}
      {supplier && (
        <PurchaseOrderForm
          supplier={supplier}
          expectedDeliveryDate={(await nextDeliveryToOrderFor(ctx, supplier.id)) ?? ""}
          lines={[]}
          stockItems={(await listStockItems(ctx)).filter((item) => item.active)}
        />
      )}
    </>
  );
}
