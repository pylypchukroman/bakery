"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { setProductionSettingsAction } from "../actions";

/** A Product's Production Buffer % and pieces per tray, saved together. */
export function ProductionSettingsForm({
  productId,
  productionBufferPercent,
  piecesPerTray,
}: {
  productId: string;
  productionBufferPercent: string;
  piecesPerTray: number | null;
}) {
  const [error, action, pending] = useActionState(setProductionSettingsAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="id" value={productId} />
      <Field label="Production Buffer %">
        <Input
          name="productionBufferPercent"
          defaultValue={productionBufferPercent}
          inputMode="decimal"
          required
          className="w-28 text-right tabular-nums"
        />
      </Field>
      <Field label="Pieces per tray">
        <Input
          name="piecesPerTray"
          type="number"
          min={1}
          step={1}
          defaultValue={piecesPerTray ?? ""}
          placeholder="None"
          className="w-28 text-right tabular-nums"
        />
      </Field>
      <Button type="submit" variant="outline" disabled={pending}>
        Save
      </Button>
      {error && (
        <StatusText tone="error" role="alert" className="basis-full">
          {error}
        </StatusText>
      )}
    </form>
  );
}
