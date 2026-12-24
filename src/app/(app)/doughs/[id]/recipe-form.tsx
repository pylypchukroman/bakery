"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useActionState, useState } from "react";
import { Field } from "@/components/field";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import type { RecipeComponent, RecipeLine } from "@/server/recipes/values";
import { saveDoughRecipeAction } from "../actions";

type Row = { key: number; component: string; quantity: string };

const valueOf = (c: { componentKind: string; componentId: string }) => `${c.componentKind}:${c.componentId}`;

/** One form for a Dough's yield and all its Recipe lines, saved with one Save. */
export function DoughRecipeForm({
  doughId,
  yieldKg,
  lines,
  components,
}: {
  doughId: string;
  yieldKg: string;
  lines: RecipeLine[];
  components: RecipeComponent[];
}) {
  const [problems, action, pending] = useActionState(saveDoughRecipeAction, null);
  const [rows, setRows] = useState<Row[]>(() =>
    lines.map((line, key) => ({ key, component: valueOf(line), quantity: line.quantity })),
  );
  const [nextKey, setNextKey] = useState(lines.length);

  // Existing lines stay selectable even if their component is no longer offered (inactive).
  const options = [...components];
  for (const line of lines) {
    if (!options.some((o) => valueOf(o) === valueOf(line))) options.push(line);
  }
  const groups = [
    { label: "Stock Items", options: options.filter((o) => o.componentKind === "stock_item") },
    { label: "Doughs", options: options.filter((o) => o.componentKind === "dough") },
  ].filter((group) => group.options.length > 0);
  const unitOf = (value: string) => options.find((o) => valueOf(o) === value)?.entryUnit ?? "";

  const change = (key: number, patch: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = () => {
    setRows((current) => [...current, { key: nextKey, component: options[0] ? valueOf(options[0]) : "", quantity: "" }]);
    setNextKey(nextKey + 1);
  };

  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="id" value={doughId} />
      {problems && (
        <div role="alert" className="flex flex-col gap-1">
          {problems.map((problem) => (
            <StatusText key={problem} tone="error">
              {problem}
            </StatusText>
          ))}
        </div>
      )}
      {rows.length === 0 && <p className="text-muted-foreground">No Recipe yet.</p>}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((row, index) => (
            <li key={row.key} className="flex items-center gap-2">
              <NativeSelect
                name="component"
                value={row.component}
                onChange={(e) => change(row.key, { component: e.target.value })}
                aria-label={`Line ${index + 1}: Stock Item or Dough`}
                className="w-56"
              >
                {groups.map((group) => (
                  <NativeSelectOptGroup key={group.label} label={group.label}>
                    {group.options.map((o) => (
                      <NativeSelectOption key={valueOf(o)} value={valueOf(o)}>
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
                onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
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
      <Field label="Batch yields (kg)">
        <Input name="yieldKg" defaultValue={yieldKg} required inputMode="decimal" className="w-28 tabular-nums" />
      </Field>
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </form>
  );
}
