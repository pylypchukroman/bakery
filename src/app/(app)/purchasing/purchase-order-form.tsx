import { Trash2Icon } from "lucide-react";
import { ActionForm } from "@/app/action-form";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { StockItem } from "@/server/stock";
import { deletePurchaseOrderAction, savePurchaseOrderAction } from "./actions";

export type PurchaseOrderFormProps = {
  /** Set when editing an open Purchase Order. */
  id?: string;
  supplier: { id: string; name: string };
  /** yyyy-mm-dd, or "" when there is no default. */
  expectedDeliveryDate: string;
  lines: { stockItemId: string; quantity: string }[];
  /** Stock Items that can be chosen: the active ones. */
  stockItems: Pick<StockItem, "id" | "name" | "unit">[];
};

const BLANK_ROWS = 5;

/** Enter or edit one Purchase Order. The Supplier is fixed once chosen. */
export function PurchaseOrderForm({ id, supplier, expectedDeliveryDate, lines, stockItems }: PurchaseOrderFormProps) {
  const rows = [...lines, ...Array.from({ length: BLANK_ROWS }, () => null)];
  return (
    <ActionForm action={savePurchaseOrderAction} className="grid max-w-2xl gap-4">
      <input type="hidden" name="id" value={id ?? ""} />
      <input type="hidden" name="supplierId" value={supplier.id} />
      <p>
        From <strong>{supplier.name}</strong>
      </p>
      <Field label="Expected delivery date">
        <Input type="date" name="expectedDeliveryDate" defaultValue={expectedDeliveryDate} required className="w-auto" />
      </Field>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stock Item</TableHead>
            <TableHead>Quantity</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((line, n) => (
            <TableRow key={n}>
              <TableCell>
                <input type="hidden" name="row" value={n} />
                <NativeSelect
                  name={`stockItemId.${n}`}
                  defaultValue={line?.stockItemId ?? ""}
                  aria-label={`Stock Item ${n + 1}`}
                  className="min-w-48"
                >
                  <NativeSelectOption value="">—</NativeSelectOption>
                  {stockItems.map((item) => (
                    <NativeSelectOption key={item.id} value={item.id}>
                      {item.name} ({item.unit})
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </TableCell>
              <TableCell>
                <Input
                  name={`quantity.${n}`}
                  inputMode="decimal"
                  defaultValue={line?.quantity ?? ""}
                  aria-label={`Quantity ${n + 1}`}
                  className="w-28 text-right tabular-nums"
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div>
        <Button type="submit">Save Purchase Order</Button>
      </div>
    </ActionForm>
  );
}

export function DeletePurchaseOrderButton({ id }: { id: string }) {
  return (
    <ActionForm action={deletePurchaseOrderAction} className="grid gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="destructive">
        <Trash2Icon aria-hidden />
        Delete Purchase Order
      </Button>
    </ActionForm>
  );
}
