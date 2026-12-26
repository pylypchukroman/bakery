"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { RecipeLinesField } from "@/components/recipe-lines-field";
import { ProblemList } from "@/components/problem-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RecipeComponent, RecipeLine } from "@/server/recipes/values";
import { saveDoughRecipeAction } from "../actions";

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

  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="id" value={doughId} />
      <ProblemList problems={problems} />
      <RecipeLinesField lines={lines} components={components} />
      <Field label="Batch yields (kg)">
        <Input name="yieldKg" defaultValue={yieldKg} required inputMode="decimal" className="w-28 tabular-nums" />
      </Field>
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </form>
  );
}
