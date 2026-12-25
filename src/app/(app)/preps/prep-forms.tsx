"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActiveBadge } from "@/components/active-badge";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { TableCell, TableRow } from "@/components/ui/table";
import type { Prep } from "@/server/recipes";
import { PREP_TYPE_NAMES, PREP_TYPES, type PrepType } from "@/server/recipes/values";
import { STOCK_UNITS } from "@/server/stock/values";
import { createPrepAction, editPrepAction, setPrepActiveAction, setPrepYieldAction } from "./actions";

export function CreatePrepForm() {
  const [error, action, pending] = useActionState(createPrepAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <Label>
        New Prep <Input name="name" required className="w-56" />
      </Label>
      <Label>
        Type <TypeSelect defaultValue="dough" />
      </Label>
      <Label>
        Batch yields
        <Input name="yieldQuantity" required inputMode="decimal" className="w-28" />
      </Label>
      <Label>
        Yield unit
        <NativeSelect name="yieldUnit" defaultValue="kg">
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
      <p className="basis-full text-muted-foreground">The yield unit can&apos;t be changed once the Prep exists.</p>
    </form>
  );
}

export function PrepRow({ prep }: { prep: Prep }) {
  const [editError, edit, editing] = useActionState(editPrepAction, null);
  const [yieldError, setYield, settingYield] = useActionState(setPrepYieldAction, null);
  const [toggleError, toggle, toggling] = useActionState(setPrepActiveAction, null);
  const error = editError ?? yieldError ?? toggleError;
  return (
    <TableRow>
      <TableCell>
        <Link href={`/preps/${prep.id}`}>{prep.name}</Link>
        {error && (
          <StatusText tone="error" role="alert" className="mt-1">
            {error}
          </StatusText>
        )}
      </TableCell>
      <TableCell>{PREP_TYPE_NAMES[prep.type]}</TableCell>
      <TableCell>
        <form action={setYield} className="flex items-center gap-2">
          <input type="hidden" name="id" value={prep.id} />
          <Input
            name="yieldQuantity"
            defaultValue={prep.yieldQuantity}
            aria-label={`Batch yield of ${prep.name} in ${prep.yieldUnit}`}
            required
            inputMode="decimal"
            className="w-28"
          />
          <span>{prep.yieldUnit}</span>
          <Button type="submit" variant="outline" disabled={settingYield}>
            Set
          </Button>
        </form>
      </TableCell>
      <TableCell>
        <ActiveBadge active={prep.active} />
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap gap-2">
          <form action={edit} className="flex gap-2">
            <input type="hidden" name="id" value={prep.id} />
            <Input name="name" defaultValue={prep.name} aria-label={`New name for ${prep.name}`} required className="w-56" />
            <TypeSelect defaultValue={prep.type} aria-label={`Type of ${prep.name}`} />
            <Button type="submit" variant="outline" disabled={editing}>
              Save
            </Button>
          </form>
          <form action={toggle}>
            <input type="hidden" name="id" value={prep.id} />
            <input type="hidden" name="active" value={String(!prep.active)} />
            <Button type="submit" variant="outline" disabled={toggling}>
              {prep.active ? "Deactivate" : "Reactivate"}
            </Button>
          </form>
        </div>
      </TableCell>
    </TableRow>
  );
}

function TypeSelect({ defaultValue, "aria-label": ariaLabel }: { defaultValue: PrepType; "aria-label"?: string }) {
  return (
    <NativeSelect name="type" defaultValue={defaultValue} aria-label={ariaLabel} required>
      <PrepTypeOptions />
    </NativeSelect>
  );
}

/** One option per Prep type, for the type select in the Prep forms and the Preps page's filter. */
export function PrepTypeOptions() {
  return PREP_TYPES.map((t) => (
    <NativeSelectOption key={t} value={t}>
      {PREP_TYPE_NAMES[t]}
    </NativeSelectOption>
  ));
}
