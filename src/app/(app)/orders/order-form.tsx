import { Trash2Icon } from "lucide-react";
import { ActionForm } from "@/app/action-form";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { OrderSource } from "@/server/orders";
import { deleteOrderAction, saveOrderAction } from "./actions";
import { SOURCE_LABELS } from "./dates";

type Option = { id: string; name: string };

export type OrderFormProps = {
  customer: Option;
  deliveryDate: string;
  source: OrderSource;
  orderRef: string | null;
  lines: { productId: string; quantity: number; notes: string | null }[];
  /** Products that can be chosen (active ones, plus any already on the Order). */
  products: Option[];
};

const BLANK_ROWS = 5;

/** Enter or edit one Order. Customer and Delivery Date are fixed: they identify the Order. */
export function OrderForm({ customer, deliveryDate, source, orderRef, lines, products }: OrderFormProps) {
  const rows = [...lines, ...Array.from({ length: BLANK_ROWS }, () => null)];
  return (
    <ActionForm action={saveOrderAction} className="grid max-w-3xl gap-4">
      <input type="hidden" name="customerId" value={customer.id} />
      <input type="hidden" name="deliveryDate" value={deliveryDate} />
      <p>
        <strong>{customer.name}</strong>, delivery on <strong className="tabular-nums">{deliveryDate}</strong>
      </p>
      <div className="flex flex-wrap gap-3">
        <Field label="Source">
          <NativeSelect name="source" defaultValue={source} required>
            {Object.entries(SOURCE_LABELS).map(([value, label]) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Order Ref">
          <Input name="orderRef" defaultValue={orderRef ?? ""} className="w-56" />
        </Field>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Product</TableHead>
            <TableHead>Quantity</TableHead>
            <TableHead>Notes</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((line, n) => (
            <TableRow key={n}>
              <TableCell>
                <input type="hidden" name="row" value={n} />
                <NativeSelect
                  name={`productId.${n}`}
                  defaultValue={line?.productId ?? ""}
                  aria-label={`Product ${n + 1}`}
                  className="min-w-48"
                >
                  <NativeSelectOption value="">—</NativeSelectOption>
                  {products.map((p) => (
                    <NativeSelectOption key={p.id} value={p.id}>
                      {p.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </TableCell>
              <TableCell>
                <Input
                  name={`quantity.${n}`}
                  type="number"
                  min={1}
                  step={1}
                  defaultValue={line?.quantity ?? ""}
                  aria-label={`Quantity ${n + 1}`}
                  className="w-24 text-right tabular-nums"
                />
              </TableCell>
              <TableCell>
                <Input
                  name={`notes.${n}`}
                  defaultValue={line?.notes ?? ""}
                  aria-label={`Notes ${n + 1}`}
                  className="min-w-48"
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div>
        <Button type="submit">Save Order</Button>
      </div>
    </ActionForm>
  );
}

export function DeleteOrderButton({ id }: { id: string }) {
  return (
    <ActionForm action={deleteOrderAction} className="grid gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="destructive">
        <Trash2Icon aria-hidden />
        Delete Order
      </Button>
    </ActionForm>
  );
}
