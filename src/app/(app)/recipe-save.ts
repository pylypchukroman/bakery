import { revalidatePath } from "next/cache";
import type { CreateResult } from "@/components/create-with-recipe-dialog";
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

const linesForm = recipeForm.omit({ id: true });

/** A Recipe form's lines: each `component` is "kind:id", paired with `quantity` by position. */
function readLines(form: FormData): RecipeLineInput[] {
  const { component, quantity } = parseForm(linesForm, form);
  return component.map((key, i) => ({ ...parseComponentKey(key), quantity: quantity[i] ?? "" }));
}

/** Every problem a refused save listed; anything that isn't a domain error is rethrown. */
function problemsOf(error: unknown): string[] {
  if (error instanceof ValidationError) return error.problems;
  const message = domainErrorMessage(error);
  if (message === undefined) throw error;
  return [message];
}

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
    const { id } = parseForm(recipeForm.pick({ id: true }), form);
    await save(ctx, id, readLines(form));
  } catch (error) {
    return problemsOf(error);
  }
  revalidatePath(revalidate, "layout");
  return null;
}

/**
 * The body of a create-with-Recipe pop-up's action: `create` gets the Recipe lines and
 * returns the new item's name. A refusal comes back as its problems; on success
 * `revalidate` (a layout path) is revalidated.
 */
export async function createWithRecipeForm(
  form: FormData,
  revalidate: string,
  create: (ctx: RequestContext, lines: RecipeLineInput[]) => Promise<{ name: string }>,
): Promise<CreateResult> {
  const ctx = await requirePageContext();
  let created;
  try {
    created = await create(ctx, readLines(form));
  } catch (error) {
    return { problems: problemsOf(error) };
  }
  revalidatePath(revalidate, "layout");
  return { created: created.name };
}
