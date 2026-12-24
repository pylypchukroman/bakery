"use client";

import { ActionForm } from "@/app/action-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { StockUnit } from "@/server/stock/values";
import { deleteStockCountAction, saveStockCountAction } from "./actions";

export type CountRow = { stockItemId: string; name: string; unit: StockUnit; quantity: string };

/** A date and one quantity field per Stock Item; blanks are "not counted this time". */
export function StockCountForm({ id, date, rows }: { id?: string; date: string; rows: CountRow[] }) {
  return (
    <ActionForm action={saveStockCountAction} className="grid max-w-xl gap-4">
      <input type="hidden" name="id" value={id ?? ""} />
      <Label className="w-fit">
        Counted at the end of
        <Input type="date" name="date" defaultValue={date} required className="w-44" />
      </Label>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stock Item</TableHead>
            <TableHead>Quantity</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.stockItemId}>
              <TableCell>
                <label htmlFor={`quantity-${row.stockItemId}`}>{row.name}</label>
                <input type="hidden" name="item" value={row.stockItemId} />
              </TableCell>
              <TableCell>
                <span className="flex items-center gap-2">
                  <Input
                    id={`quantity-${row.stockItemId}`}
                    name={`quantity.${row.stockItemId}`}
                    defaultValue={row.quantity}
                    inputMode="decimal"
                    className="w-28"
                  />
                  {row.unit}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-muted-foreground">Leave a Stock Item blank if you didn&apos;t count it this time.</p>
      <Button type="submit" className="w-fit">
        {id ? "Save Stock Count" : "Record Stock Count"}
      </Button>
    </ActionForm>
  );
}

export function DeleteStockCountForm({ id }: { id: string }) {
  return (
    <ActionForm action={deleteStockCountAction} className="grid gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="outline" className="w-fit">
        Delete Stock Count
      </Button>
    </ActionForm>
  );
}
