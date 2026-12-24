"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createProduct, deactivateProduct, reactivateProduct, removeProductAlias, renameProduct } from "@/server/catalog";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { ValidationError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { saveProductRecipe } from "@/server/recipes";
import type { RequestContext } from "@/server/request-context";

/** null on success, otherwise a message to show next to the form. */
export type ActionResult = string | null;

async function run(operation: (ctx: RequestContext) => Promise<unknown>): Promise<ActionResult> {
  const ctx = await requirePageContext();
  try {
    await operation(ctx);
  } catch (error) {
    const message = domainErrorMessage(error);
    if (message === undefined) throw error;
    return message;
  }
  revalidatePath("/products", "layout");
  return null;
}

const named = z.object({ name: z.string() });
const renamed = z.object({ id: z.string(), name: z.string() });
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });
const alias = z.object({ aliasId: z.string() });

export async function createProductAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => createProduct(ctx, parseForm(named, form)));
}

export async function renameProductAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, name } = parseForm(renamed, form);
    return renameProduct(ctx, id, name);
  });
}

export async function setProductActiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, active } = parseForm(activeFlag, form);
    return active === "true" ? reactivateProduct(ctx, id) : deactivateProduct(ctx, id);
  });
}

export async function removeProductAliasAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => removeProductAlias(ctx, parseForm(alias, form).aliasId));
}

/** null on success, otherwise every problem to list above the Recipe form. */
export type RecipeResult = string[] | null;

const recipe = z.object({
  id: z.string(),
  component: z.array(z.string()),
  quantity: z.array(z.string()),
});

/** Saves every line of a Product's Recipe. Each `component` is "kind:id", paired with `quantity` by position. */
export async function saveProductRecipeAction(_prev: RecipeResult, form: FormData): Promise<RecipeResult> {
  const ctx = await requirePageContext();
  try {
    const { id, component, quantity } = parseForm(recipe, form);
    const lines = component.map((value, i) => {
      const [componentKind = "", componentId = ""] = value.split(":");
      return { componentKind, componentId, quantity: quantity[i] ?? "" };
    });
    await saveProductRecipe(ctx, id, { lines });
  } catch (error) {
    if (error instanceof ValidationError) return error.problems;
    const message = domainErrorMessage(error);
    if (message === undefined) throw error;
    return [message];
  }
  revalidatePath("/products", "layout");
  return null;
}
