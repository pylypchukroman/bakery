import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type CreateResult, domainErrorMessage, parseForm } from "@/server/actions";
import { ValidationError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import type { StageInput } from "@/server/production";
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
function formLines(form: FormData): RecipeLineInput[] {
  const { component, quantity } = parseForm(linesForm, form);
  return component.map((key, i) => ({ ...parseComponentKey(key), quantity: quantity[i] ?? "" }));
}

const stagesForm = z.object({
  type: z.array(z.string()),
  daysBefore: z.array(z.string()),
  shiftId: z.array(z.string()),
  note: z.array(z.string()),
});

/** A whole number typed in a form; NaN when blank, so the domain refuses it rather than reading 0. */
export function formNumber(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

/** A stage-list form's stages: each `type`, `daysBefore`, `shiftId` and `note`, paired by position. */
export function formStages(form: FormData): StageInput[] {
  const { type, daysBefore, shiftId, note } = parseForm(stagesForm, form);
  return type.map((t, i) => ({
    type: t,
    daysBefore: formNumber(daysBefore[i] ?? ""),
    shiftId: shiftId[i] ?? "",
    note: note[i] ?? "",
  }));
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
  return saveWholeListForm(form, revalidate, (ctx, id) => save(ctx, id, formLines(form)));
}

/**
 * The body of any whole-list save action (a Recipe's lines, a stage list): reads the owner's
 * `id`, and `save` reads its own fields. A refusal comes back as its list of problems; on
 * success `revalidate` (a layout path) is revalidated.
 */
export async function saveWholeListForm(
  form: FormData,
  revalidate: string,
  save: (ctx: RequestContext, ownerId: string) => Promise<unknown>,
): Promise<RecipeResult> {
  const ctx = await requirePageContext();
  try {
    const { id } = parseForm(recipeForm.pick({ id: true }), form);
    await save(ctx, id);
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
    created = await create(ctx, formLines(form));
  } catch (error) {
    return { problems: problemsOf(error) };
  }
  revalidatePath(revalidate, "layout");
  return { created: created.name };
}
