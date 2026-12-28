import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type CreateResult, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import { parseComponentKey, type RecipeLineInput } from "@/server/recipes/values";
import type { RequestContext } from "@/server/request-context";
import { type ListSaveResult, problemsOf, saveWholeListForm } from "./whole-list-save";

const linesForm = z.object({
  component: z.array(z.string()),
  quantity: z.array(z.string()),
});

/** A Recipe form's lines: each `component` is "kind:id", paired with `quantity` by position. */
function formLines(form: FormData): RecipeLineInput[] {
  const { component, quantity } = parseForm(linesForm, form);
  return component.map((key, i) => ({ ...parseComponentKey(key), quantity: quantity[i] ?? "" }));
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
): Promise<ListSaveResult> {
  return saveWholeListForm(form, revalidate, (ctx, id) => save(ctx, id, formLines(form)));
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
    created = await create(ctx, formLines(form));
  } catch (error) {
    return { problems: problemsOf(error) };
  }
  revalidatePath(revalidate, "layout");
  return { created: created.name };
}
