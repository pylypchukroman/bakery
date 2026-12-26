import { revalidatePath } from "next/cache";
import { z } from "zod";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { ValidationError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { parseComponentKey, type RecipeLineInput } from "@/server/recipes/values";
import type { RequestContext } from "@/server/request-context";

/** null on success, otherwise every problem to list above the Recipe form. */
export type RecipeResult = string[] | null;

const recipeForm = z.object({
  id: z.string(),
  component: z.array(z.string()),
  quantity: z.array(z.string()),
});

/**
 * The body of a Recipe form's save action. Reads the owner's `id` and the lines: each
 * `component` is "kind:id", paired with `quantity` by position. A refusal comes back as
 * its list of problems; on success `revalidate` (a layout path) is revalidated.
 */
export async function saveRecipeForm(
  form: FormData,
  revalidate: string,
  save: (ctx: RequestContext, ownerId: string, lines: RecipeLineInput[]) => Promise<unknown>,
): Promise<RecipeResult> {
  const ctx = await requirePageContext();
  try {
    const { id, component, quantity } = parseForm(recipeForm, form);
    const lines = component.map((key, i) => ({ ...parseComponentKey(key), quantity: quantity[i] ?? "" }));
    await save(ctx, id, lines);
  } catch (error) {
    if (error instanceof ValidationError) return error.problems;
    const message = domainErrorMessage(error);
    if (message === undefined) throw error;
    return [message];
  }
  revalidatePath(revalidate, "layout");
  return null;
}
