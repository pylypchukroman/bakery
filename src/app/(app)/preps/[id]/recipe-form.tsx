"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { RecipeLinesField } from "@/components/recipe-lines-field";
import { ProblemList } from "@/components/problem-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RecipeComponent, RecipeLine } from "@/server/recipes/values";
import type { StockUnit } from "@/server/stock/values";
import { savePrepRecipeAction } from "../actions";

/** One form for a Prep's yield and all its Recipe lines, saved with one Save. */
export function PrepRecipeForm({
  prepId,
  yieldQuantity,
  yieldUnit,
  lines,
  components,
}: {
  prepId: string;
  yieldQuantity: string;
  yieldUnit: StockUnit;
  lines: RecipeLine[];
  components: RecipeComponent[];
}) {
  const [problems, action, pending] = useActionState(savePrepRecipeAction, null);

  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="id" value={prepId} />
      <ProblemList problems={problems} />
      <RecipeLinesField lines={lines} components={components} />
      <Field label={`Batch yields (${yieldUnit})`}>
        <Input name="yieldQuantity" defaultValue={yieldQuantity} required inputMode="decimal" className="w-28 tabular-nums" />
      </Field>
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </form>
  );
}
