"use client";

import { useActionState } from "react";
import { ActiveBadge } from "@/components/active-badge";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TableCell, TableRow } from "@/components/ui/table";
import type { Supplier } from "@/server/purchasing";
import { WEEKDAY_LABELS, WEEKDAYS } from "@/server/purchasing/values";
import {
  createSupplierAction,
  renameSupplierAction,
  setSupplierActiveAction,
  setSupplierScheduleAction,
} from "./actions";

export function CreateSupplierForm() {
  const [error, action, pending] = useActionState(createSupplierAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <Label>
        New Supplier <Input name="name" required className="w-56" />
      </Label>
      <Button type="submit" disabled={pending}>
        Add
      </Button>
      {error && (
        <StatusText tone="error" role="alert" inline>
          {error}
        </StatusText>
      )}
    </form>
  );
}

/** An editable Supplier row: name, delivery days and Order Deadline, status. */
export function SupplierRow({ supplier }: { supplier: Supplier }) {
  const [renameError, rename, renaming] = useActionState(renameSupplierAction, null);
  const [scheduleError, schedule, scheduling] = useActionState(setSupplierScheduleAction, null);
  const [toggleError, toggle, toggling] = useActionState(setSupplierActiveAction, null);
  const error = renameError ?? scheduleError ?? toggleError;
  return (
    <TableRow>
      <TableCell>
        <form action={rename} className="flex gap-2">
          <input type="hidden" name="id" value={supplier.id} />
          <Input name="name" defaultValue={supplier.name} aria-label={`Name of ${supplier.name}`} required className="w-56" />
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
      <TableCell colSpan={2}>
        <form action={schedule} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="id" value={supplier.id} />
          <fieldset className="flex gap-2">
            <legend className="sr-only">Delivery days of {supplier.name}</legend>
            {WEEKDAYS.map((day) => (
              <label key={day} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  name="deliveryWeekdays"
                  value={day}
                  defaultChecked={supplier.deliveryWeekdays.includes(day)}
                />
                {WEEKDAY_LABELS[day]}
              </label>
            ))}
          </fieldset>
          <Label className="flex items-center gap-1">
            Order
            <Input
              type="number"
              name="deadlineDaysBefore"
              min={0}
              step={1}
              defaultValue={supplier.deadlineDaysBefore}
              aria-label={`Days before delivery to order from ${supplier.name}`}
              required
              className="w-16"
            />
            days before, by
            <Input
              type="time"
              name="deadlineTime"
              defaultValue={supplier.deadlineTime}
              aria-label={`Order Deadline time for ${supplier.name}`}
              required
              className="w-28"
            />
          </Label>
          <Button type="submit" variant="outline" disabled={scheduling}>
            Save
          </Button>
        </form>
      </TableCell>
      <TableCell>
        <ActiveBadge active={supplier.active} />
      </TableCell>
      <TableCell>
        <form action={toggle}>
          <input type="hidden" name="id" value={supplier.id} />
          <input type="hidden" name="active" value={String(!supplier.active)} />
          <Button type="submit" variant="outline" disabled={toggling}>
            {supplier.active ? "Deactivate" : "Reactivate"}
          </Button>
        </form>
      </TableCell>
    </TableRow>
  );
}
