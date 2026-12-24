"use client";

import { useActionState } from "react";
import { RecipeLinesField } from "@/components/recipe-lines-field";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import type { RecipeComponent, RecipeLine } from "@/server/recipes/values";
import { saveProductRecipeAction } from "../actions";

/** One form for all the Recipe lines of one unit of a Product, saved with one Save. */
export function ProductRecipeForm({
  productId,
  lines,
  components,
}: {
  productId: string;
  lines: RecipeLine[];
  components: RecipeComponent[];
}) {
  const [problems, action, pending] = useActionState(saveProductRecipeAction, null);

  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="id" value={productId} />
      {problems && (
        <div role="alert" className="flex flex-col gap-1">
          {problems.map((problem) => (
            <StatusText key={problem} tone="error">
              {problem}
            </StatusText>
          ))}
        </div>
      )}
      <RecipeLinesField lines={lines} components={components} />
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </form>
  );
}
