"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActiveBadge } from "@/components/active-badge";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TableCell, TableRow } from "@/components/ui/table";
import type { Dough } from "@/server/recipes";
import { createDoughAction, renameDoughAction, setDoughActiveAction, setDoughYieldAction } from "./actions";

export function CreateDoughForm() {
  const [error, action, pending] = useActionState(createDoughAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <Label>
        New Dough <Input name="name" required className="w-56" />
      </Label>
      <Label>
        Batch yields (kg)
        <Input name="yieldKg" required inputMode="decimal" className="w-28" />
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

export function DoughRow({ dough }: { dough: Dough }) {
  const [renameError, rename, renaming] = useActionState(renameDoughAction, null);
  const [yieldError, setYield, settingYield] = useActionState(setDoughYieldAction, null);
  const [toggleError, toggle, toggling] = useActionState(setDoughActiveAction, null);
  const error = renameError ?? yieldError ?? toggleError;
  return (
    <TableRow>
      <TableCell>
        <Link href={`/doughs/${dough.id}`}>{dough.name}</Link>
        {error && (
          <StatusText tone="error" role="alert" className="mt-1">
            {error}
          </StatusText>
        )}
      </TableCell>
      <TableCell>
        <form action={setYield} className="flex gap-2">
          <input type="hidden" name="id" value={dough.id} />
          <Input
            name="yieldKg"
            defaultValue={dough.yieldKg}
            aria-label={`Batch yield of ${dough.name} in kg`}
            required
            inputMode="decimal"
            className="w-28"
          />
          <Button type="submit" variant="outline" disabled={settingYield}>
            Set
          </Button>
        </form>
      </TableCell>
      <TableCell>
        <ActiveBadge active={dough.active} />
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap gap-2">
          <form action={rename} className="flex gap-2">
            <input type="hidden" name="id" value={dough.id} />
            <Input name="name" defaultValue={dough.name} aria-label={`New name for ${dough.name}`} required className="w-56" />
            <Button type="submit" variant="outline" disabled={renaming}>
              Rename
            </Button>
          </form>
          <form action={toggle}>
            <input type="hidden" name="id" value={dough.id} />
            <input type="hidden" name="active" value={String(!dough.active)} />
            <Button type="submit" variant="outline" disabled={toggling}>
              {dough.active ? "Deactivate" : "Reactivate"}
            </Button>
          </form>
        </div>
      </TableCell>
    </TableRow>
  );
}
