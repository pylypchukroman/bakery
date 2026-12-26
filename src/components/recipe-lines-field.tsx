"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import {
  COMPONENT_KIND_NAMES,
  COMPONENT_KINDS,
  componentKey,
  type RecipeComponent,
  type RecipeLine,
} from "@/server/recipes/values";

type Row = { key: number; component: string; quantity: string };

/**
 * The editable lines of a Recipe, inside a Recipe form: add, change and remove rows.
 * Each row submits `component` ("kind:id") and `quantity`, paired by position.
 * `onRowsChange` hears a line added or removed (typing is heard through the form's input events).
 */
export function RecipeLinesField({
  lines,
  components,
  onRowsChange,
}: {
  lines: RecipeLine[];
  components: RecipeComponent[];
  onRowsChange?: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    lines.map((line, key) => ({ key, component: componentKey(line), quantity: line.quantity })),
  );
  const [nextKey, setNextKey] = useState(lines.length);

  // Existing lines stay selectable even if their component is no longer offered (inactive).
  const options = [...components];
  for (const line of lines) {
    if (!options.some((o) => componentKey(o) === componentKey(line))) options.push(line);
  }
  const groups = COMPONENT_KINDS.map((kind) => ({
    label: `${COMPONENT_KIND_NAMES[kind]}s`,
    options: options.filter((o) => o.componentKind === kind),
  })).filter((group) => group.options.length > 0);
  const unitOf = (value: string) => options.find((o) => componentKey(o) === value)?.entryUnit ?? "";

  const change = (key: number, patch: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = () => {
    setRows((current) => [...current, { key: nextKey, component: options[0] ? componentKey(options[0]) : "", quantity: "" }]);
    setNextKey(nextKey + 1);
    onRowsChange?.();
  };
  const remove = (key: number) => {
    setRows((current) => current.filter((r) => r.key !== key));
    onRowsChange?.();
  };

  return (
    <>
      {rows.length === 0 && <p className="text-muted-foreground">No Recipe yet.</p>}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((row, index) => (
            <li key={row.key} className="flex flex-wrap items-center gap-2">
              <NativeSelect
                name="component"
                value={row.component}
                onChange={(e) => change(row.key, { component: e.target.value })}
                aria-label={`Line ${index + 1}: Stock Item or Prep`}
                className="w-56"
              >
                {groups.map((group) => (
                  <NativeSelectOptGroup key={group.label} label={group.label}>
                    {group.options.map((o) => (
                      <NativeSelectOption key={componentKey(o)} value={componentKey(o)}>
                        {o.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelectOptGroup>
                ))}
              </NativeSelect>
              <Input
                name="quantity"
                value={row.quantity}
                onChange={(e) => change(row.key, { quantity: e.target.value })}
                aria-label={`Line ${index + 1}: quantity in ${unitOf(row.component)}`}
                inputMode="decimal"
                required
                className="w-28 text-right tabular-nums"
              />
              <span className="w-10 text-muted-foreground">{unitOf(row.component)}</span>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove line ${index + 1}`}
                onClick={() => remove(row.key)}
              >
                <XIcon aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" variant="outline" onClick={add} disabled={options.length === 0}>
        <PlusIcon aria-hidden className="size-4" />
        Add line
      </Button>
    </>
  );
}
