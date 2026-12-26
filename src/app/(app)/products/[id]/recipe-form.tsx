"use client";

import { useActionState } from "react";
import { RecipeLinesField } from "@/components/recipe-lines-field";
import { ProblemList } from "@/components/problem-list";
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
      <ProblemList problems={problems} />
      <RecipeLinesField lines={lines} components={components} />
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </form>
  );
}
