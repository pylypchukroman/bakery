import { Trash2Icon } from "lucide-react";
import { ActionForm } from "@/app/action-form";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PurchaseOrder } from "@/server/purchasing";
import type { StockItem } from "@/server/stock";
import {
  deletePurchaseOrderAction,
  receivePurchaseOrderAction,
  savePurchaseOrderAction,
  saveReceivedNowAction,
} from "./actions";

export type PurchaseOrderFormProps = {
  /** Set when editing an open Purchase Order. */
  id?: string;
  supplier: { id: string; name: string };
  /** yyyy-mm-dd, or "" when there is no default. */
  expectedDeliveryDate: string;
  lines: { stockItemId: string; quantity: string }[];
  /** Stock Items that can be chosen: the active ones. */
  stockItems: Pick<StockItem, "id" | "name" | "unit">[];
  /** Received now: the date is the received date, today at the latest, and the lines are what came. */
  receivedNow?: { today: string };
};

const BLANK_ROWS = 5;

/** Enter or edit one Purchase Order, or record one received now. The Supplier is fixed once chosen. */
export function PurchaseOrderForm({ id, supplier, expectedDeliveryDate, lines, stockItems, receivedNow }: PurchaseOrderFormProps) {
  const rows = [...lines, ...Array.from({ length: BLANK_ROWS }, () => null)];
  return (
    <ActionForm action={receivedNow ? saveReceivedNowAction : savePurchaseOrderAction} className="grid max-w-2xl gap-4">
      <input type="hidden" name="id" value={id ?? ""} />
      <input type="hidden" name="supplierId" value={supplier.id} />
      <p>
        From <strong>{supplier.name}</strong>
      </p>
      {receivedNow ? (
        <Field label="Received date">
          <Input type="date" name="receivedDate" defaultValue={receivedNow.today} max={receivedNow.today} required className="w-auto" />
        </Field>
      ) : (
        <Field label="Expected delivery date">
          <Input type="date" name="expectedDeliveryDate" defaultValue={expectedDeliveryDate} required className="w-auto" />
        </Field>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stock Item</TableHead>
            <TableHead>{receivedNow ? "Quantity received" : "Quantity"}</TableHead>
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
        <Button type="submit">{receivedNow ? "Save received delivery" : "Save Purchase Order"}</Button>
      </div>
    </ActionForm>
  );
}

/**
 * Receive an open Purchase Order: the quantity that came on each line, pre-filled with what was
 * ordered (0 for a line that didn't come), and the date it came, today at the latest.
 */
export function ReceivePurchaseOrderForm({ order, today }: { order: PurchaseOrder; today: string }) {
  return (
    <ActionForm action={receivePurchaseOrderAction} className="grid max-w-2xl gap-4">
      <input type="hidden" name="id" value={order.id} />
      <p>
        From <strong>{order.supplierName}</strong>, expected {order.expectedDeliveryDate}
      </p>
      <Field label="Received date">
        <Input type="date" name="receivedDate" defaultValue={today} max={today} required className="w-auto" />
      </Field>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stock Item</TableHead>
            <TableHead>Ordered</TableHead>
            <TableHead>Received</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {order.lines.map((line, n) => (
            <TableRow key={line.stockItemId}>
              <TableCell>
                <input type="hidden" name="row" value={n} />
                <input type="hidden" name={`stockItemId.${n}`} value={line.stockItemId} />
                {line.name}
              </TableCell>
              <TableCell className="tabular-nums">
                {line.quantity} {line.unit}
              </TableCell>
              <TableCell>
                <Input
                  name={`quantity.${n}`}
                  inputMode={line.unit === "each" ? "numeric" : "decimal"}
                  defaultValue={line.quantity}
                  aria-label={`${line.name} received, in ${line.unit}`}
                  className="w-28 text-right tabular-nums"
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div>
        <Button type="submit">Receive Purchase Order</Button>
      </div>
    </ActionForm>
  );
}

/** Step 1 of a new or received-now Purchase Order: choose the Supplier, sent back as ?supplierId=. */
export function SupplierPicker({ suppliers, selectedId }: { suppliers: { id: string; name: string }[]; selectedId?: string }) {
  if (suppliers.length === 0) return <p className="text-muted-foreground">There are no active Suppliers yet.</p>;
  return (
    <form className="flex flex-wrap items-end gap-3">
      <Field label="Supplier">
        <NativeSelect name="supplierId" defaultValue={selectedId ?? ""} required>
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
