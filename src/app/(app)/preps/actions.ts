"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import {
  createPrep,
  deactivatePrep,
  reactivatePrep,
  renamePrep,
  savePrepRecipe,
  setPrepYield,
} from "@/server/recipes";
import type { RequestContext } from "@/server/request-context";
import { type RecipeResult, saveRecipeForm } from "../recipe-save";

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
  revalidatePath("/preps", "layout");
  return null;
}

const created = z.object({ name: z.string(), yieldQuantity: z.string(), yieldUnit: z.string() });
const renamed = z.object({ id: z.string(), name: z.string() });
const yieldSet = z.object({ id: z.string(), yieldQuantity: z.string() });
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });

export async function createPrepAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => createPrep(ctx, parseForm(created, form)));
}

export async function renamePrepAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, name } = parseForm(renamed, form);
    return renamePrep(ctx, id, name);
  });
}

export async function setPrepYieldAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, yieldQuantity } = parseForm(yieldSet, form);
    return setPrepYield(ctx, id, yieldQuantity);
  });
}

export async function setPrepActiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, active } = parseForm(activeFlag, form);
    return active === "true" ? reactivatePrep(ctx, id) : deactivatePrep(ctx, id);
  });
}

const recipeYield = z.object({ yieldQuantity: z.string() });

/** Saves the yield and every line of a Prep's Recipe. */
export async function savePrepRecipeAction(_prev: RecipeResult, form: FormData): Promise<RecipeResult> {
  return saveRecipeForm(form, "/preps", (ctx, id, lines) =>
    savePrepRecipe(ctx, id, { yieldQuantity: parseForm(recipeYield, form).yieldQuantity, lines }),
  );
}
