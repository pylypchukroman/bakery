"use client";

import { useActionState, type ReactNode } from "react";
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
  renameStockItemAction,
  setStockItemActiveAction,
  setStockItemKindAction,
} from "./actions";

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
        <NativeSelect name="kind" defaultValue="ingredient">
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

/** An editable Stock Item row; `countCells` are the Stock on Hand cells between Unit and Status. */
export function StockItemRow({ item, countCells }: { item: StockItem; countCells: ReactNode }) {
  const [renameError, rename, renaming] = useActionState(renameStockItemAction, null);
  const [kindError, setKind, settingKind] = useActionState(setStockItemKindAction, null);
  const [toggleError, toggle, toggling] = useActionState(setStockItemActiveAction, null);
  const error = renameError ?? kindError ?? toggleError;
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
          <NativeSelect name="kind" defaultValue={item.kind} aria-label={`Kind of ${item.name}`}>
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
        <ActiveBadge active={item.active} />
      </TableCell>
      <TableCell>
        <form action={toggle}>
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="active" value={String(!item.active)} />
          <Button type="submit" variant="outline" disabled={toggling}>
            {item.active ? "Deactivate" : "Reactivate"}
          </Button>
        </form>
      </TableCell>
    </TableRow>
  );
}
