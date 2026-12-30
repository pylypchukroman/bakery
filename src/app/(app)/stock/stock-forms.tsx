"use client";

import { useActionState, type ReactNode } from "react";
import { DeleteButton } from "@/components/delete-button";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { TableCell, TableRow } from "@/components/ui/table";
import type { StockItem } from "@/server/stock";
import { ActiveBadge } from "@/components/active-badge";
import { STOCK_ITEM_KIND_LABELS, STOCK_ITEM_KINDS, STOCK_UNITS } from "@/server/stock/values";
import {
  createStockItemAction,
  deleteStockItemAction,
  reactivateStockItemAction,
  renameStockItemAction,
  setStockItemKindAction,
  setStockItemPurchasingAction,
} from "./actions";

/** Wide enough for "Ingredient" and "Packaging" beside the select's arrow, from the spacing scale. */
const KIND_WIDTH = "w-40";

function KindOptions() {
  return (
    <>
      {STOCK_ITEM_KINDS.map((kind) => (
        <NativeSelectOption key={kind} value={kind}>
          {STOCK_ITEM_KIND_LABELS[kind]}
        </NativeSelectOption>
      ))}
    </>
  );
}

export function CreateStockItemForm() {
  const [error, action, pending] = useActionState(createStockItemAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <Label>
        New Stock Item <Input name="name" required className="w-56" />
      </Label>
      <Label>
        Kind
        <NativeSelect name="kind" defaultValue="ingredient" className={KIND_WIDTH}>
          <KindOptions />
        </NativeSelect>
      </Label>
      <Label>
        Unit
        <NativeSelect name="unit" defaultValue="kg">
          {STOCK_UNITS.map((unit) => (
            <NativeSelectOption key={unit} value={unit}>
              {unit}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Label>
      <Button type="submit" disabled={pending}>
        Add
      </Button>
      {error && (
        <StatusText tone="error" role="alert" inline>
          {error}
        </StatusText>
      )}
      <p className="basis-full text-muted-foreground">The unit can&apos;t be changed once the Stock Item exists.</p>
    </form>
  );
}

/** A Supplier the org_admin can choose for a Stock Item. */
export type SupplierOption = { id: string; name: string };

/**
 * An editable Stock Item row; `countCells` are the Stock on Hand cells between Unit and the
 * purchasing settings. `suppliers` are the active Suppliers; an inactive one already chosen stays offered.
 */
export function StockItemRow({
  item,
  countCells,
  suppliers,
}: {
  item: StockItem;
  countCells: ReactNode;
  suppliers: SupplierOption[];
}) {
  const [renameError, rename, renaming] = useActionState(renameStockItemAction, null);
  const [kindError, setKind, settingKind] = useActionState(setStockItemKindAction, null);
  const [purchasingError, setPurchasing, settingPurchasing] = useActionState(setStockItemPurchasingAction, null);
  const [reactivateError, reactivate, reactivating] = useActionState(reactivateStockItemAction, null);
  const [deleteError, remove, deleting] = useActionState(deleteStockItemAction, null);
  const error = renameError ?? kindError ?? purchasingError ?? reactivateError ?? deleteError;
  const formId = `purchasing-${item.id}`;
  const options =
    item.supplierId && item.supplierName && !suppliers.some((s) => s.id === item.supplierId)
      ? [...suppliers, { id: item.supplierId, name: `${item.supplierName} (inactive)` }]
      : suppliers;
  return (
    <TableRow>
      <TableCell>
        <form action={rename} className="flex gap-2">
          <input type="hidden" name="id" value={item.id} />
          <Input name="name" defaultValue={item.name} aria-label={`Name of ${item.name}`} required className="w-56" />
          <Button type="submit" variant="outline" disabled={renaming}>
            Rename
          </Button>
        </form>
        {error && (
          <StatusText tone="error" role="alert" className="mt-1">
            {error}
          </StatusText>
        )}
      </TableCell>
      <TableCell>
        <form action={setKind} className="flex gap-2">
          <input type="hidden" name="id" value={item.id} />
          <NativeSelect name="kind" defaultValue={item.kind} aria-label={`Kind of ${item.name}`} className={KIND_WIDTH}>
            <KindOptions />
          </NativeSelect>
          <Button type="submit" variant="outline" disabled={settingKind}>
            Set
          </Button>
        </form>
      </TableCell>
      <TableCell>{item.unit}</TableCell>
      {countCells}
      <TableCell>
        <form id={formId} action={setPurchasing}>
          <input type="hidden" name="id" value={item.id} />
          <NativeSelect name="supplierId" defaultValue={item.supplierId ?? ""} aria-label={`Supplier of ${item.name}`}>
            <NativeSelectOption value="">None</NativeSelectOption>
            {options.map((s) => (
              <NativeSelectOption key={s.id} value={s.id}>
                {s.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </form>
      </TableCell>
      <TableCell>
        <Input
          form={formId}
          name="packSize"
          defaultValue={item.packSize ?? ""}
          inputMode="decimal"
          placeholder="None"
          aria-label={`Pack size of ${item.name}, ${item.unit}`}
          className="w-24"
        />
      </TableCell>
      <TableCell>
        <div className="flex gap-2">
          <Input
            form={formId}
            name="safetyStock"
            defaultValue={item.safetyStock ?? ""}
            inputMode="decimal"
            required
            aria-label={`Safety Stock of ${item.name}, ${item.unit}`}
            className="w-24"
          />
          <Button type="submit" form={formId} variant="outline" disabled={settingPurchasing}>
            Save
          </Button>
        </div>
      </TableCell>
      <TableCell>
        <ActiveBadge active={item.active} />
      </TableCell>
      <TableCell>
        <div className="flex gap-2">
          {!item.active && (
            <form action={reactivate}>
              <input type="hidden" name="id" value={item.id} />
              <Button type="submit" variant="outline" disabled={reactivating}>
                Reactivate
              </Button>
            </form>
          )}
          <DeleteButton
            id={item.id}
            name={item.name}
            explanation="The Stock Item is removed for good. One in a Recipe, a Stock Count or a Purchase Order can't be deleted."
            action={remove}
            pending={deleting}
          />
        </div>
      </TableCell>
    </TableRow>
  );
}
