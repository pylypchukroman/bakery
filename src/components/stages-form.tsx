"use client";

import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useActionState, useState } from "react";
import { ProblemList } from "@/components/problem-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { MAX_STAGE_DAYS_BEFORE, MAX_STAGE_NOTE_LENGTH, STAGE_TYPE_NAMES, STAGE_TYPES } from "@/server/production/values";

/** A whole-list save action: null on success, otherwise every problem to list above the form. */
type SaveStagesAction = (previous: string[] | null, form: FormData) => Promise<string[] | null>;

type StageRow = { key: number; type: string; daysBefore: string; shiftId: string; note: string };
export type ShiftOption = { id: string; name: string };

/**
 * A Product's or Prep's whole ordered stage list, saved with one Save: add, reorder, change and
 * remove rows. Submits the owner's `id`, then each row's `type`, `daysBefore`, `shiftId` and `note`,
 * paired by position.
 */
export function StagesForm({
  save,
  ownerId,
  owner,
  daysBeforeOf,
  newType,
  stages,
  shifts,
}: {
  save: SaveStagesAction;
  ownerId: string;
  /** "Product" or "Prep", as the empty list names it. */
  owner: string;
  /** What days before counts back from: "the Delivery Date". */
  daysBeforeOf: string;
  /** The type a new row starts with. */
  newType: string;
  stages: { type: string; daysBefore: number; shiftId: string; shiftName: string; note: string | null }[];
  /** The active Shifts, in Shift order. */
  shifts: ShiftOption[];
}) {
  const [problems, action, pending] = useActionState(save, null);
  const [rows, setRows] = useState<StageRow[]>(() =>
    stages.map((s, key) => ({ key, type: s.type, daysBefore: String(s.daysBefore), shiftId: s.shiftId, note: s.note ?? "" })),
  );
  const [nextKey, setNextKey] = useState(stages.length);

  // A saved stage's Shift stays selectable even if it has since been deactivated; saving it is refused.
  const options = [...shifts];
  for (const s of stages) {
    if (!options.some((o) => o.id === s.shiftId)) options.push({ id: s.shiftId, name: `${s.shiftName} (inactive)` });
  }

  const change = (key: number, patch: Partial<StageRow>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = () => {
    setRows((current) => [...current, { key: nextKey, type: newType, daysBefore: "0", shiftId: shifts[0]?.id ?? "", note: "" }]);
    setNextKey(nextKey + 1);
  };
  const move = (index: number, by: -1 | 1) =>
    setRows((current) => {
      const next = [...current];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });

  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="id" value={ownerId} />
      <ProblemList problems={problems} />
      {rows.length === 0 && <p className="text-muted-foreground">No stages yet: the Production Plan doesn&apos;t make this {owner}.</p>}
      {rows.length > 0 && (
        <ol className="flex flex-col gap-2">
          {rows.map((row, index) => (
            <li key={row.key} className="flex flex-wrap items-center gap-2">
              <span className="w-6 text-right text-muted-foreground tabular-nums">{index + 1}.</span>
              <NativeSelect
                name="type"
                value={row.type}
                onChange={(e) => change(row.key, { type: e.target.value })}
                aria-label={`Stage ${index + 1}: type`}
                className="w-36"
              >
                {STAGE_TYPES.map((type) => (
                  <NativeSelectOption key={type} value={type}>
                    {STAGE_TYPE_NAMES[type]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Input
                name="daysBefore"
                type="number"
                min={0}
                max={MAX_STAGE_DAYS_BEFORE}
                step={1}
                value={row.daysBefore}
                onChange={(e) => change(row.key, { daysBefore: e.target.value })}
                aria-label={`Stage ${index + 1}: days before ${daysBeforeOf}`}
                required
                className="w-20 text-right tabular-nums"
              />
              <span className="text-muted-foreground">days before, on</span>
              <NativeSelect
                name="shiftId"
                value={row.shiftId}
                onChange={(e) => change(row.key, { shiftId: e.target.value })}
                aria-label={`Stage ${index + 1}: Shift`}
                className="w-36"
              >
                {options.map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Input
                name="note"
                value={row.note}
                maxLength={MAX_STAGE_NOTE_LENGTH}
                onChange={(e) => change(row.key, { note: e.target.value })}
                aria-label={`Stage ${index + 1}: note`}
                placeholder="Note (optional)"
                className="w-64"
              />
              <Button type="button" variant="ghost" aria-label={`Move stage ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                <ArrowUpIcon aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Move stage ${index + 1} down`}
                disabled={index === rows.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDownIcon aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove stage ${index + 1}`}
                onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
              >
                <XIcon aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ol>
      )}
      {shifts.length === 0 ? (
        <p className="text-muted-foreground">Add a Shift in Settings before adding stages.</p>
      ) : (
        <Button type="button" variant="outline" onClick={add}>
          <PlusIcon aria-hidden className="size-4" />
          Add stage
        </Button>
      )}
      <Button type="submit" disabled={pending}>
        Save stages
      </Button>
    </form>
  );
}
